const qualities = (m) =>
  m === "seedance-2.6-flash"
    ? ["480p", "720p", "1080p"]
    : m === "seedance-2.6"
      ? ["720p", "1080p", "4k"]
      : ["720p", "1080p"];
const wb = (a, label, id = "") => btn(a, label, "", "mini", id);
const histories = new Map(),
  groupSet = new Set(),
  eraseSet = new Set();
let suppressBundle = false,
  onlyUnused = false,
  sharedOnly = false;
function rememberCanvas() {
  if (!state || !canvas()) return;
  const p = P(),
    snap = JSON.stringify({
      nodes: p.nodes,
      edges: p.edges || [],
      serial: p.serial,
      sel: p.sel,
    });
  const h = histories.get(p.id) || { prev: [], next: [] };
  if (snap !== h.now) {
    if (h.now) h.prev.push(h.now);
    if (h.prev.length > 60) h.prev.shift();
    h.now = snap;
    h.next = [];
    histories.set(p.id, h);
  }
}
function undoCanvas(back) {
  rememberCanvas();
  const h = histories.get(P().id),
    s = (back ? h.prev : h.next).pop();
  if (!s) return;
  (back ? h.next : h.prev).push(h.now);
  h.now = s;
  Object.assign(P(), JSON.parse(s));
  delete P().plan;
  flowSync(P());
  render();
  save();
}
function jump(n) {
  const p = P(),
    b = $(".plane");
  p.sel = n.id;
  p.x = b.clientWidth / 2 - (n.x + 180) * p.z;
  p.y = b.clientHeight / 2 - (n.y + 110) * p.z;
  board();
  nodeEl(n)?.animate(
    [{ outline: "5px solid #ff9438" }, { outline: "3px solid #7462ff" }],
    1600,
  );
  save();
}
const nodeEl = (n) =>
  document.querySelector('[data-node="' + CSS.escape(n.id) + '"]');
window.addEventListener(
  "pointerdown",
  (e) => {
    if (
      !state ||
      !canvas() ||
      spaceDown ||
      e.button ||
      !e.target.closest(".plane")
    )
      return;
    const p = P(),
      box = e.target.closest(".refBundle"),
      n = box && p.nodes.find((n) => n.id === box.dataset.id);
    if (!n && (!e.shiftKey || e.target.closest("button,input,textarea")))
      return;
    e.stopImmediatePropagation();
    e.preventDefault();
    const x = e.clientX,
      y = e.clientY,
      ox = n?.bundle?.x ?? n?.x - 198,
      oy = n?.bundle?.y ?? n?.y + 32;
    const rect = document.createElement("div");
    rect.className = "wbRect";
    if (!n) {
      groupSet.clear();
      document.body.append(rect);
    }
    let moved = false,
      frame = 0;
    function move(t) {
      const dx = t.clientX - x,
        dy = t.clientY - y;
      if (!moved && Math.hypot(dx, dy) <= 5) return;
      moved = true;
      if (n) {
        n.bundle = { x: ox + dx / p.z, y: oy + dy / p.z };
        if (!frame)
          frame = requestAnimationFrame(() => {
            frame = 0;
            box.style.transform =
              "translate3d(" +
              (n.bundle.x - ox) +
              "px," +
              (n.bundle.y - oy) +
              "px,0)";
            for (const edge of portLinks.get(n.id) || [])
              if (edge.bundle) shape(edge);
          });
      } else
        Object.assign(rect.style, {
          left: Math.min(x, t.clientX) + "px",
          top: Math.min(y, t.clientY) + "px",
          width: Math.abs(dx) + "px",
          height: Math.abs(dy) + "px",
        });
    }
    function end() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (n) {
        if (moved) {
          cancelAnimationFrame(frame);
          box.style.transform = "";
          box.style.left = n.bundle.x + "px";
          box.style.top = n.bundle.y + "px";
          for (const edge of portLinks.get(n.id) || [])
            if (edge.bundle) shape(edge);
          suppressBundle = true;
          setTimeout(() => (suppressBundle = false), 200);
          deferViewSave();
        }
      } else {
        const r = rect.getBoundingClientRect();
        rect.remove();
        for (const o of shotsOf(p)) {
          const b = nodeEl(o)?.getBoundingClientRect();
          if (
            b &&
            b.left < r.right &&
            b.right > r.left &&
            b.top < r.bottom &&
            b.bottom > r.top
          )
            groupSet.add(o.id);
        }
        board();
        toast("框选 " + groupSet.size + " 镜 · 工具中批量修改");
      }
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  },
  true,
);
window.addEventListener(
  "click",
  (e) => {
    if (suppressBundle && e.target.closest(".refBundle")) {
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  },
  true,
);
window.addEventListener(
  "keydown",
  (e) => {
    if (!state || !canvas()) return;
    if ($("#wbCompare") && /^[123]$/.test(e.key)) {
      const b = $("#wbB");
      if (b.options.length >= +e.key) {
        b.selectedIndex = +e.key - 1;
        b.onchange();
      }
      return;
    }
    if (!e.ctrlKey || modal.open || $("#generationReview")) return;
    const k = e.key.toLowerCase();
    if (
      !["f", "z", "y"].includes(k) ||
      (k !== "f" && e.target.matches("textarea,input,[contenteditable]"))
    )
      return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (k === "f") actions150.searchShots();
    else undoCanvas(k === "z");
  },
  true,
);
function riskWords(s) {
  return [
    ...s.matchAll(
      /绝对化|全网第一|国家级|百分之百|100%有效|包治百病|暴力血腥|色情|裸露|永久治愈|免检产品/g,
    ),
  ];
}
function qc(d) {
  const scan = References.scan(d, References.list(d, asset));
  return [
    ...new Set([
      ...(d.prompt.match(
        /绝对化|全网第一|国家级|百分之百|100%有效|包治百病|暴力血腥|色情|裸露|永久治愈|免检产品/g,
      ) || []),
      ...scan.issues.map((x) => "未绑定 @" + x.word),
      ...d.refs
        .filter(
          (k) =>
            asset(k)?.type === "video" && !scan.tokens.some((t) => t.id === k),
        )
        .map((k) => "未提及 @" + (d.aliases?.[k] || asset(k).name)),
    ]),
  ];
}
function studioTools() {
  const p = P(),
    shots = shotsOf(p),
    bar = $(".bar");
  if (!bar) return;
  const jobs = db.tasks.filter(
    (t) => t.project === p.id && (t.remote || t.result || t.submitted),
  );
  const sums = {};
  for (const t of jobs) {
    const k = t.d.resolution && t.d.type === "video" ? t.d.resolution : "图片",
      v = t.d.estimate?.match(/¥([\d.]+)/)?.[1];
    sums[k] = (sums[k] || 0) + (v ? +v / (t.d.count || 1) : 0);
  }
  const stats =
    jobs.length +
    " 次 · 估 ¥" +
    Object.values(sums)
      .reduce((a, b) => a + b, 0)
      .toFixed(2);
  const label = bar.querySelector("small");
  if (label) {
    label.textContent = stats;
    label.title =
      Object.entries(sums)
        .map(([k, v]) => k + " ¥" + v.toFixed(3))
        .join(" / ") + " · 无报价记录未计金额";
  }
  if (!$("#wbTools"))
    bar.insertAdjacentHTML(
      "afterbegin",
      '<div id="wbTools">' +
        wb("workbench", "工具") +
        wb("queuePanel", "队列") +
        "</div>",
    );
  for (const n of shots) {
    const el = nodeEl(n);
    if (!el) continue;
    el.classList.toggle("wbSelected", groupSet.has(n.id));
    const t = list(n).at(-1),
      good = versions(n).filter((x) => x.result),
      a = chosen(n);
    const badge =
      el.querySelector(".wbBadge") || document.createElement("button");
    badge.className = "wbBadge";
    badge.dataset.act = "versionsPlus";
    badge.dataset.id = n.id;
    const detail = [
      a ? "已采纳 v" + (a.version || good.indexOf(a) + 1) : "未采纳",
      t?.status || "草稿",
      t?.d.resolution || n.d.resolution,
      t
        ? Math.round(((t.modified || Date.now()) - t.created) / 1000) + "s"
        : "",
      good.length + " 版",
    ]
      .filter(Boolean)
      .join(" · ");
    const active = pendingFor(n) || flowBusy(t);
    const shown = a || good.at(-1);
    badge.textContent =
      String(n.order).padStart(2, "0") +
      " · " +
      (active
        ? n.d.resolution || "图片"
        : shown?.d.resolution || n.d.resolution || "图片") +
      (shown ? " · v" + (shown.version || good.indexOf(shown) + 1) : "") +
      " · " +
      (pendingFor(n) ||
        (flowBusy(t)
          ? taskLabel(t)
          : t?.error
            ? t.status
            : a
              ? "采纳"
              : taskLabel(t)));
    badge.title = detail + " " + (t?.error || "点击对比、采纳或换清晰度重抽");
    badge.dataset.phase = active
      ? "busy"
      : t?.error
        ? "error"
        : a
          ? "approved"
          : flowBusy(t)
            ? "busy"
            : "idle";
    if (!badge.isConnected) el.querySelector(".picture").append(badge);
    const issues = qc(n.d);
    if (issues.length) {
      badge.classList.add("wbWarn");
      badge.textContent += " ⚠";
      badge.title = issues.join(" / ");
    }
  }
}
function classifyImages(p) {
  for (const t of db.tasks) {
    const a = t.d.classify,
      f = asset(t.result);
    if (
      t.project !== p.id ||
      !f ||
      f.trash ||
      !a ||
      resources(p).some((r) => r.file === f.id)
    )
      continue;
    registerAI(p, f, a, false);
  }
}
function cloneShot(p, n) {
  need(n?.d, "请选择分镜");
  const o = structuredClone(n);
  o.id = uid();
  o.shotId = o.id;
  o.order = ++p.serial;
  o.title = shotTitle(n) + " B";
  o.x += 60;
  o.y += 380;
  if (o.bundle) o.bundle.y += 380;
  delete o.adopt;
  delete o.previousAdopt;
  delete o.origin;
  p.nodes.push(o);
  for (const [a, b] of [...(p.edges || [])])
    if (b === n.id) p.edges.push([a, o.id]);
  p.sel = o.id;
  return o;
}
function batchChange(p, ids, params) {
  const shots = ids.map((id) => findShot(p, id));
  need(
    shots.length && shots.every((n) => n?.d.type === "video"),
    "请选择视频分镜",
  );
  const next = shots.map((n) => {
    const d = { ...n.d };
    for (const k of ["model", "resolution", "seconds", "ratio"])
      if (params[k]) d[k] = params[k];
    need(
      db.models.video.includes(d.model) &&
        qualities(d.model).includes(d.resolution) &&
        Number.isInteger(d.seconds) &&
        d.seconds >= 4 &&
        d.seconds <= 30 &&
        ["auto", "16:9", "9:16", "1:1", "4:3", "3:4", "21:9"].includes(d.ratio),
      "请检查模型、画幅、清晰度及秒数",
    );
    return d;
  });
  shots.forEach((n, i) => (n.d = next[i]));
  delete p.plan;
}
function frameButtons(k) {
  return asset(k)?.type === "video"
    ? wb("takeNow", "截当前帧", k) +
        wb("takeCurrentNext", "当前帧接下一镜", k) +
        wb("takeTail", "截尾帧", k) +
        wb("takeNext", "尾帧接下一镜", k)
    : "";
}
async function extractFrame(p, n, k, time, bind) {
  need(asset(k)?.type === "video", "请选择视频");
  const next = bind && shotsOf(p).find((o) => o.order > n?.order);
  if (bind) need(next, "没有下一镜");
  const file = await api("frame", { project: p.id, file: k, time });
  db = await api("info");
  const row = registerAI(p, asset(file), {
    alias: "衔接帧" + resources(p).length,
    role_name: "衔接帧",
  });
  if (next) {
    next.d.refs.push(file);
    (next.d.aliases ??= {})[file] = row.alias;
    if (next.managed) {
      const b = (next.bindingsAI ??= []);
      b.push({
        ...row,
        order: b.length + 1,
        role: References.role(next.d.mode, "image", b.length),
      });
    }
    References.sync(next.d, asset);
  }
  return row;
}
async function mediaCheck(d, p, n) {
  if (!d.refs.length) return true;
  const rows = await api("probe", d.refs);
  for (const x of rows)
    if (x.issues.length) {
      const msg = x.name + " · " + x.issues.join("、");
      if (asset(x.id).type !== "video")
        throw Error(msg + "，请生成轻量副本再绑定");
      if (
        !(await askStudio(
          msg,
          "生成 MP4 副本，最长保留前 30 秒，原件保留。",
          "压缩并替换参考",
        ))
      )
        return false;
      const k = await api("compress", { file: x.id, project: p.id });
      db = await api("info");
      d.refs = d.refs.map((id) => (id === x.id ? k : id));
      if (n?.managed) {
        const old = n.bindingsAI?.find((b) => recordAI(p, b)?.file === x.id);
        const row = registerAI(p, asset(k), {
          alias: d.aliases?.[x.id],
          category: "reference_video",
        });
        if (old)
          Object.assign(old, {
            asset_id: row.asset_id,
            version_id: row.version_id,
          });
        else {
          toast("已存入项目，请审核后手动替换上游参考");
          d.refs = d.refs.map((v) => (v === k ? x.id : v));
          await save();
          render();
          return false;
        }
      }
      if (d.aliases?.[x.id]) d.aliases[k] = d.aliases[x.id];
      d.bindings = [];
      References.sync(d, asset);
      await save();
      render();
      if (n?.managed) {
        toast("请先审核新副本，再提交");
        return false;
      }
      return mediaCheck(d, p, n);
    }
  return true;
}
function queueBody() {
  return (
    (pendingGeneration?.pid === P().id
      ? "<p>" +
        esc(pendingGeneration.name + " · " + pendingGeneration.label) +
        "</p>"
      : "") +
      db.tasks
        .filter((t) => t.project === P().id)
        .reverse()
        .map(
          (t) =>
            "<p>" +
            esc(
              (P().nodes.find((n) => n.id === t.node)?.title ||
                t.d.prompt.slice(0, 24)) +
                " · " +
                taskLabel(t) +
                " " +
                (t.transferStep || "") +
                " " +
                (t.error || ""),
            ) +
            (flowBusy(t)
              ? wb("halt", "停止", t.id)
              : ["下载中断", "待查询"].includes(t.status)
                ? wb("resume", "续查", t.id)
                : "") +
            "</p>",
        )
        .join("") || "暂无任务"
  );
}
function refreshQueue() {
  if ($("#wbQueue")) $("#wbQueue").innerHTML = queueBody();
}
function failed(p) {
  return shotsOf(p).filter((n) =>
    ["准备失败", "生成失败"].includes(
      db.tasks.filter((t) => t.node === n.id && t.project === p.id).at(-1)
        ?.status,
    ),
  );
}
function enforceCost(ds, cap) {
  const prices = ds.map((d) => estimate(d).match(/¥([\d.]+)/)?.[1]);
  const total = prices.reduce((v, x) => v + Number(x), 0);
  if (cap != null)
    need(
      Number.isFinite(cap) &&
        cap >= 0 &&
        Number.isFinite(total) &&
        total <= cap + 1e-8,
      "预算不足或缺少可靠报价，已拦截",
      "BUDGET_EXCEEDED",
    );
  return total;
}
async function submitMany(p, shots, cap) {
  await save();
  need(shots.length, "没有可提交的分镜");
  const drafts = shots.map((n) => structuredClone(n.d));
  const total = enforceCost(drafts, cap),
    rev = revision(p);
  const args = [];
  for (const [i, n] of shots.entries()) {
    gateAI(p, n);
    const d = drafts[i];
    need(d.type === "video", "批量队列仅支持视频");
    need(await mediaCheck(d, p, n), "预检未完成");
    if (d.ratio === "auto") d.ratio = (await resolveRatio(d)).ratio;
    d.estimate = estimate(d);
    const a = { project: p.id, node: n.id, d },
      r = await api("preflight", a);
    args.push({ a, r });
  }
  const message = args
    .map(
      ({ a, r }, i) =>
        shotTitle(shots[i]) +
        " · " +
        a.d.estimate +
        " · " +
        r.service.name +
        " · " +
        r.route.kind +
        " " +
        (r.route.sites || []).join("/") +
        " · " +
        a.d.prompt.slice(0, 80),
    )
    .join("\n");
  if (
    !(await askStudio(
      "确认付费生成 " +
        shots.length +
        " 镜？预计 ¥" +
        (Number.isFinite(total) ? total.toFixed(3) : "未知"),
      message + "\npublic / cosFirst 可能公开上传。已提交任务可能计费。",
      "确认批量提交",
    ))
  )
    return;
  const ids = [];
  for (const { a, r } of args) {
    need(rev === revision(p), "项目已变化，停止后续提交");
    const v = await api("preview", a);
    need(
      v.ticket &&
        JSON.stringify(v.route) === JSON.stringify(r.route) &&
        v.service.id === r.service.id &&
        v.service.base === r.service.base &&
        v.resolved === r.resolved,
      v.issue || "上传设置已变更",
    );
    ids.push(
      await api("create", {
        ...a,
        ticket: v.ticket,
        confirmed: true,
        operation: uid(),
        approval: { confirmedAt: Date.now(), revision: rev },
      }),
    );
  }
  return ids;
}

function usages(k) {
  const hits = [],
    jobs = db.tasks.filter((t) => t.result === k).map((t) => t.id);
  const used = (d) =>
    ["refs", "imageRefs", "videoRefs", "paused", "pins"].some((key) =>
      d?.[key]?.includes(k),
    );
  for (const p of state.projects) {
    for (const n of p.nodes)
      if (
        used(n.d) ||
        jobs.includes(n.adopt) ||
        jobs.includes(n.previousAdopt) ||
        jobs.includes(n.origin) ||
        n.bindingsAI?.some((b) => recordAI(p, b)?.file === k)
      )
        hits.push({ p, n, label: p.name + " / " + shotTitle(n) });
    if (used(p.draft) || used(p.backup))
      hits.push({ p, label: p.name + " / 草稿" });
  }
  for (const c of state.products || [])
    if (c.media.includes(k)) hits.push({ label: "商品 / " + c.name });
  for (const t of db.tasks)
    if (flowBusy(t) && used(t.d)) hits.push({ label: "正在生成" });
  return hits;
}
function sortedMedia(rows) {
  const count = new Map(
    rows.map((x) => [x.f.id, usages(x.f.id).filter((r) => r.n).length]),
  );
  return rows
    .filter(
      (x) =>
        (!onlyUnused || !count.get(x.f.id)) &&
        (!sharedOnly || x.f.project === "public"),
    )
    .sort((a, b) => count.get(a.f.id) - count.get(b.f.id));
}
function eraseToolbar() {
  return (
    wb("unused", onlyUnused ? "显示全部" : "仅看 0 镜") +
    wb("shared", sharedOnly ? "全部库" : "公共库") +
    wb("eraseBatch", "永久删除 " + eraseSet.size)
  );
}
function discardable(p) {
  return db.tasks
    .filter(
      (t) =>
        t.project === p.id &&
        t.node &&
        t.result &&
        !db.tasks.some((o) => o.d.refs?.includes(t.result)) &&
        t.d.type === "video" &&
        !usages(t.result).length &&
        !state.projects.some(
          (o) =>
            o.nodes.some((n) => n.asset === t.result) ||
            resources(o).some(
              (r) => r.file === t.result && r.category !== "result",
            ),
        ),
    )
    .map((t) => t.result);
}
function removeNode(p, n) {
  p.edges = p.edges?.filter((e) => !e.includes(n.id));
  p.nodes = p.nodes.filter((o) => o !== n);
  for (const o of shotsOf(p))
    if (o.dep?.shot_id === shotId(n)) {
      delete o.dep;
      o.stale = true;
    }
  if (p.sel === n.id) p.sel = null;
  delete p.plan;
}
async function eraseFiles(ids) {
  const ui = structuredClone(state);
  for (const p of ui.projects) {
    const gone = resources(p).filter((r) => ids.includes(r.file));
    const jobs = db.tasks
      .filter((t) => ids.includes(t.result))
      .map((t) => t.id);
    for (const n of [...p.nodes]) {
      if (ids.includes(n.asset)) {
        removeNode(p, n);
        continue;
      }
      if (jobs.includes(n.adopt)) {
        n.adopt = null;
        invalidateAI(p, n);
      }
      if (jobs.includes(n.previousAdopt)) delete n.previousAdopt;
      if (jobs.includes(n.origin)) delete n.origin;
      if (n.feed) n.feed = n.feed.filter((k) => !ids.includes(k));
      if (n.bindingsAI)
        n.bindingsAI = n.bindingsAI
          .filter((b) => !gone.includes(recordAI(p, b)))
          .map((x, i) => ({ ...x, order: i + 1 }));
      if (n.sources) for (const id of ids) delete n.sources[id];
    }
    p.resources = resources(p).filter((r) => !ids.includes(r.file));
    for (const d of [p.draft, p.backup, ...p.nodes.map((n) => n.d)])
      if (d)
        for (const id of ids) {
          if (d.refs?.includes(id)) detachRef(d, id);
          for (const k of ["paused", "imageRefs", "videoRefs", "pins"])
            if (Array.isArray(d[k])) d[k] = d[k].filter((x) => x !== id);
        }
    delete p.plan;
  }
  for (const c of ui.products || []) {
    c.media = c.media.filter((k) => !ids.includes(k));
    if (ids.includes(c.main)) c.main = c.media[0];
  }
  db = await api("erase", { ids, ui });
  state = ui;
  histories.clear();
  eraseSet.clear();
  indexCache = null;
  close();
  render();
  await save();
}
async function eraseDialog(ids) {
  need(ids.length, "没有可删除的文件");
  const original = JSON.stringify(
    ids.map((k) => usages(k).map((r) => r.label)),
  );
  const msg = ids
    .map(
      (k) =>
        asset(k).name +
        " · " +
        (usages(k)
          .map((r) => r.label)
          .join("、") || "0 镜"),
    )
    .join("\n");
  if (
    (await askStudio(
      "永久删除 " + ids.length + " 项并解除所列引用？",
      msg,
      "继续",
    )) &&
    (await askStudio(
      "确认彻底删除？",
      "将删除库内原件、缩略图和记录。已导出的独立文件和其他记录共用的原件保留。",
      "永久删除",
    ))
  ) {
    need(
      original ===
        JSON.stringify(ids.map((k) => usages(k).map((r) => r.label))),
      "引用已改变，请重新确认",
    );
    await eraseFiles(ids);
  }
}
function optionsWB(arr) {
  return arr
    .map(
      (x) =>
        '<option value="' +
        esc(String(x)) +
        '">' +
        esc(String(x)) +
        "</option>",
    )
    .join("");
}
function versionPanel(id) {
  const n = P().nodes.find((o) => o.id === id);
  need(n?.d, "请选择分镜");
  P().sel = id;
  const ts = versions(n).filter(
    (t) => t.result && asset(t.result) && !asset(t.result).trash,
  );
  const choices = ts
    .map(
      (t, i) =>
        '<option value="' +
        t.id +
        '">v' +
        (t.version || i + 1) +
        " " +
        esc(t.d.resolution || "图片") +
        (t.id === n.adopt ? " ✓" : "") +
        "</option>",
    )
    .join("");
  show(
    shotTitle(n) + " · 版本对比",
    '<div class="row wrap">' +
      wb("cloneWB", "克隆分镜", id) +
      wb("phrases", "常用短语") +
      "</div>" +
      (ts.length
        ? '<div id="wbCompare">' +
          ["A", "B"]
            .map(
              (s) =>
                '<section><select id="wb' +
                s +
                '">' +
                choices +
                '</select><div id="wbPlay' +
                s +
                '"></div></section>',
            )
            .join("") +
          "</div>" +
          wb("syncWB", "同步播放") +
          "　1 / 2 / 3 切换右侧版本"
        : "尚未生成"),
    true,
  );
  if (!ts.length) return;
  for (const side of ["A", "B"]) {
    const sel = $("#wb" + side);
    sel.value = (side === "A" ? chosen(n) || ts[0] : ts.at(-1)).id;
    sel.onchange = () => {
      const t = task(sel.value);
      releasePlayers($("#wbPlay" + side));
      $("#wbPlay" + side).innerHTML =
        media(t.result, true) +
        '<div class="row wrap">' +
        (n.adopt === t.id ? "已采纳" : wb("takeVersion", "采纳", t.id)) +
        (t.d.type === "video"
          ? qualities(t.d.model)
              .map((q) => wb("rerunWB", q + " 重抽", t.id + "|" + q))
              .join("")
          : "") +
        "</div>";
    };
    sel.onchange();
  }
}
function selectRows() {
  return shotsOf(P()).filter((n) => groupSet.has(n.id));
}
async function captureWB(k, time, bind) {
  const p = P(),
    n =
      p.nodes.find((n) => versions(n).some((t) => t.result === k)) ||
      selected();
  await extractFrame(p, n, k, time, bind);
  close();
  render();
  await save();
  toast("已保存至项目参考图库");
}
Object.assign(actions150, {
  workbench() {
    const n = selected();
    show(
      "项目工具",
      "<p>" +
        esc($(".bar small").title) +
        "</p>" +
        '<div class="wbBox"><b>分镜 · Shift 拖动框选，Ctrl+Z / Y 撤销和重做</b><div>' +
        wb("searchShots", "搜索 Ctrl+F") +
        wb("clearGroup", "取消框选") +
        wb("versionsPlus", "版本对比", n?.id) +
        wb("cloneWB", "克隆分镜", n?.id) +
        wb("phrases", "短语与预检") +
        wb("batchEdit", "批量修改 " + selectRows().length) +
        wb("sendSet", "提交所选") +
        "</div><b>项目与素材</b><div>" +
        wb("series", "复制素材和别名") +
        wb("cleanupWB", "清理未采纳废片") +
        wb("packWB", "导出 ZIP") +
        wb("loadWB", "导入 ZIP") +
        wb("library", "素材管理") +
        "</div><b>后期</b><div>" +
        wb("batch", "导出采用版") +
        wb("roughWB", "无损粗剪并预览") +
        wb("openVideos", "在文件夹中打开") +
        wb("openExports", "外接后处理 · 打开导出目录") +
        "</div><small>仅拼接编码、分辨率和音轨一致的定稿。请在队列设置并发和视频直传。</small></div>",
    );
  },
  clearGroup() {
    groupSet.clear();
    close();
    board();
  },
  searchShots() {
    show(
      "搜索镜头、提示词和 @别名",
      '<input id="wbQuery" placeholder="输入关键词"><div id="wbResults"></div>',
    );
    const q = $("#wbQuery");
    q.oninput = () => {
      $("#wbResults").innerHTML = shotsOf(P())
        .filter((n) =>
          [
            shotTitle(n),
            n.d.prompt,
            ...Object.values(n.d.aliases || {}).map((x) => "@" + x),
          ]
            .join(" ")
            .toLowerCase()
            .includes(q.value.toLowerCase()),
        )
        .map(
          (n) =>
            "<p>" +
            wb("locateWB", esc(shotTitle(n)), n.id) +
            " " +
            esc(n.d.prompt.slice(0, 46)) +
            "</p>",
        )
        .join("");
    };
    q.oninput();
    q.focus();
  },
  locateWB(id) {
    close();
    jump(P().nodes.find((n) => n.id === id));
  },
  versionsPlus: versionPanel,
  syncWB() {
    for (const v of many("#wbCompare video")) {
      v.currentTime = 0;
      v.muted = true;
      v.play();
    }
  },
  async takeVersion(id) {
    await act("adopt", id);
    versionPanel(selected().id);
  },
  async rerunWB(s) {
    const [id, q] = s.split("|"),
      t = task(id),
      n = selected();
    need(t?.result && n, "版本不存在");
    need(
      !pendingGeneration && !list(n).some(flowBusy),
      "该分镜正在生成，请勿重复提交",
    );
    close();
    n.d = structuredClone(t.d);
    n.d.resolution = q;
    delete n.d.resolved;
    delete P().plan;
    render();
    await send();
  },
  async cloneWB(id) {
    const o = cloneShot(P(), selected());
    close();
    jump(o);
    await save();
  },
  phrases() {
    const d = D();
    need(d, "先选择镜头");
    show(
      "提示词预检",
      '<div class="wbWarn">' +
        qc(d).map(esc).join(" / ") +
        '</div><div class="wbBox">' +
        [
          "缓慢推近，焦点落在产品细节",
          "稳定横移，主体保持画面中央",
          "固定机位，手部自然演示",
          "口播：语气自然，每秒约四个字",
          "停顿半秒，留出转场空间",
        ]
          .map((x) => wb("phraseWB", x, x))
          .join("") +
        "</div>",
    );
  },
  phraseWB(s) {
    D().prompt += "\n" + s;
    close();
    render();
    return save();
  },
  batchEdit() {
    need(selectRows().length, "Shift 拖动框选多个镜头");
    show(
      "批量修改 · 留空保持不变",
      '<div class="wbBox">' +
        [
          ["model", "模型", db.models.video],
          ["resolution", "清晰度", ["480p", "720p", "1080p", "4k"]],
          [
            "ratio",
            "比例",
            ["auto", "16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
          ],
          ["seconds", "秒", Array.from({ length: 27 }, (_, i) => i + 4)],
        ]
          .map(
            ([k, label, arr]) =>
              label +
              '<select id="wb' +
              k +
              '">' +
              optionsWB(["", ...arr]) +
              "</select>",
          )
          .join("") +
        wb("applyWB", "应用") +
        "</div>",
    );
  },
  applyWB() {
    const args = {};
    for (const k of ["model", "resolution", "ratio", "seconds"])
      args[k] = k === "seconds" ? +$("#wb" + k).value : $("#wb" + k).value;
    batchChange(P(), selectRows().map(shotId), args);
    close();
    render();
    return save();
  },
  async sendSet() {
    close();
    await save();
    return submitMany(P(), selectRows());
  },
  queuePanel() {
    show(
      "任务队列与上传设置",
      '<div class="row wrap">视频并发 <input id="wbLimit" style="width:60px" type="number" min="1" max="8" value="' +
        (db.options.limit || 2) +
        '">' +
        wb("queueSave", "保存") +
        wb("retryWB", "重试所有失败镜头") +
        '</div><p>停止仅取消本地处理，上游可能继续计费。重试使用当前镜头草稿。</p><div id="wbQueue">' +
        queueBody() +
        "</div>",
      true,
    );
  },
  async queueSave() {
    db = await api("options", {
      limit: +$("#wbLimit").value,
    });
    close();
    toast("已保存");
  },
  halt: (id) => api("cancel", id),
  async retryWB() {
    close();
    await save();
    return submitMany(P(), failed(P()));
  },
  takeCurrentNext: (k) => captureWB(k, $("#modal video").currentTime, true),
  takeNow: (k) => captureWB(k, $("#modal video").currentTime, false),
  takeTail: (k) => captureWB(k, "tail", false),
  takeNext: (k) => captureWB(k, "tail", true),
  cleanupWB: () => eraseDialog(discardable(P())),
  eraseOne: (k) => eraseDialog([k]),
  eraseBatch: () => eraseDialog([...eraseSet]),
  markErase(k) {
    if (eraseSet.has(k)) eraseSet.delete(k);
    else eraseSet.add(k);
    drawTiles(true);
    $('[data-act="eraseBatch"]').textContent = "永久删除 " + eraseSet.size;
  },
  unused() {
    onlyUnused = !onlyUnused;
    library(false, tab);
  },
  shared() {
    sharedOnly = !sharedOnly;
    library(false, tab);
  },
  async shareWB(k) {
    await api("publicCopy", k);
    db = await api("info");
    indexCache = null;
    library(false, tab);
  },
  async series() {
    const p = P(),
      j = project("canvas");
    j.name = p.name + " · 系列";
    const ids = new Set([
      ...p.nodes.flatMap((n) => (n.asset ? [n.asset] : n.d?.refs || [])),
      ...resources(p)
        .filter((r) => r.category !== "result")
        .map((r) => r.file),
    ]);
    for (const k of ids) {
      const f = asset(k);
      if (!f || f.trash) continue;
      const rows = resources(p).filter(
        (r) => r.file === k && r.category !== "result",
      );
      const alias = shotsOf(p)
        .map((n) => n.d.aliases?.[k])
        .find(Boolean);
      for (const row of rows.length ? rows : [{}])
        registerAI(j, f, { ...row, alias: row.alias || alias });
    }
    state.projects.unshift(j);
    state.current.canvas = j.id;
    close();
    render();
    fit();
    await save();
  },
  async packWB() {
    await save();
    const file = await api("zip", { project: P().id });
    if (file) {
      close();
      toast("项目已打包 " + file);
    }
  },
  async loadWB() {
    await save();
    const r = await api("zip", { import: true });
    if (r) {
      db = r;
      state = r.state;
      state.current.canvas = state.projects[0].id;
      histories.clear();
      close();
      render();
      await save();
    }
  },
  async roughWB() {
    await save();
    const k = await api("rough", P().id);
    db = await api("info");
    previewAsset(k);
  },
  openExports: () => api("openExports", P().id),
  openVideos: () => api("openVideos", P().id),
});

function setClassification(n, a) {
  const category =
    {
      角色三视图: "character_turnaround",
      三视图: "character_turnaround",
      场景: "scene",
      道具: "prop",
      商品: "prop",
      product: "prop",
      参考图: "image",
    }[a.category] || a.category;
  need(
    ["character_turnaround", "scene", "prop", "image"].includes(category),
    "不支持的参考图分类",
  );
  const role_name = strAI(a.role_name || n.title || "参考图"),
    view_role = strAI(a.view_role);
  n.d.classify = {
    category,
    role_name,
    view_role,
    alias: strAI(a.alias || role_name + view_role)
      .replace(/^@/, "")
      .replace(/\s/g, ""),
  };
}
document.addEventListener("input", (e) => {
  const t = e.target;
  if (!state || !canvas() || t.tagName !== "TEXTAREA") return;
  const n = t.dataset.shot
    ? P().nodes.find((n) => n.id === t.dataset.shot)
    : selected();
  if (!n?.d) return;
  let note = t.parentElement.querySelector(".wbIssues");
  if (!note) {
    note = document.createElement("small");
    note.className = "wbIssues wbWarn";
    t.after(note);
  }
  note.textContent = qc({ ...n.d, prompt: t.value }).join(" / ");
});

Object.assign(actions150, {
  sZero() {
    shelf.onlyZero = !shelf.onlyZero;
    paintShelf();
  },
  sDestroy() {
    return eraseDialog([...new Set(shelf.picked.map((r) => r.file))]);
  },
});
