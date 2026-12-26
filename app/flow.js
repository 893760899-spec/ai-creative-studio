// All edges are directional. Adopted output is a version, never a filename guess.
const flowBusy = (t) =>
  t &&
  ["准备素材", "准备提交", "正在提交", "排队中", "生成中", "下载中"].includes(
    t.status,
  );
function flowSource(p, n) {
  return (
    db.tasks
      .filter((t) => t.project === p.id && t.node === n.id && t.result)
      .find((t) => t.id === n.adopt) ||
    db.tasks
      .filter((t) => t.project === p.id && t.node === n.id && t.result)
      .at(-1)
  );
}
function flowResult(p, t) {
  const f = asset(t?.result);
  if (!f || f.trash || f.missing || t.project !== p.id) return;
  let r = resources(p).find((x) => x.file === f.id && x.category === "result");
  if (!r) {
    const id = recordAI(p, { asset_id: f.id, version_id: "v1" })
      ? "out-" + t.id
      : f.id;
    r = registerAI(
      p,
      f,
      { asset_id: id, category: "result", role_name: f.name },
      false,
    );
  }
  if (r.approval_status !== "approved") {
    r.approval_status = "approved";
    r.approvedAt = Date.now();
  }
  return r;
}
function flowLinks(p) {
  const pairs = [...(p.edges || [])];
  for (const n of shotsOf(p)) {
    const prev = n.dep && findShot(p, n.dep.shot_id);
    if (prev) pairs.push([prev.id, n.id]);
  }
  return pairs;
}
function flowInputs(p, n) {
  const ids = [];
  for (const [id, to] of p.edges || []) {
    if (to !== n.id) continue;
    const src = p.nodes.find((o) => o.id === id);
    if (!src || src.note || src.asset || n.dep?.shot_id === shotId(src))
      continue;
    ids.push(src);
  }
  return ids;
}
function flowSync(p) {
  if (!p || p.mode !== "canvas") return;
  if (typeof classifyImages === "function") classifyImages(p);
  for (const t of db.tasks)
    if (t.project === p.id && t.result && asset(t.result)?.type === "video")
      flowResult(p, t);
  for (const n of shotsOf(p)) {
    const prev = n.dep && findShot(p, n.dep.shot_id);
    const upstream = flowInputs(p, n);
    if (prev) upstream.unshift(prev);
    if (!upstream.length && !n.feed?.length) continue;
    const outputs = upstream.map((o) => flowSource(p, o)).filter(Boolean);
    const files = [...new Set(outputs.map((t) => t.result))];
    const old = n.feed || [];
    if (prev && prev.adopt && !prev.stale && !n.stale)
      n.dep.result_version_id = prev.adopt;
    if (
      old.join("|") === files.join("|") &&
      files.every((k) => n.d.refs.includes(k))
    )
      continue;
    const retain = (n.bindingsAI || []).map((x) => recordAI(p, x)?.file);
    for (const k of old)
      if (!files.includes(k) && !retain.includes(k)) detachRef(n.d, k);
    if (old.length && old.join("|") !== files.join("|") && files.length) {
      n.stale = true;
      n.previousAdopt = n.adopt || n.previousAdopt;
      n.adopt = null;
      invalidateAI(p, n);
    }
    n.d.refs = [...new Set([...n.d.refs, ...files])];
    n.feed = files;
    if (n.d.type === "image" && n.d.refs.length) n.d.imageMode = "edit";
  }
}
function flowCheck(p, n) {
  if (!n?.d || n.note) return;
  const d = n.d;
  need(d.prompt.trim(), "分镜提示词为空");
  const rows = References.list(d, asset);
  need(new Set(d.refs).size === d.refs.length, "参考重复，请检查素材顺序");
  if (d.type === "video" && d.mode === "frames")
    need(
      rows.length >= 1 &&
        rows.length <= 2 &&
        rows.every((x) => x.type === "image"),
      "首尾帧只能按顺序绑定首帧图、尾帧图",
    );
  for (const r of rows) {
    const f = asset(r.id);
    need(f && !f.trash && !f.missing, "参考原件不可用");
    need(d.type === "video" || f.type === "image", "图片分镜只能使用图片");
    need(
      !rows.some(
        (o) =>
          o !== r &&
          o.alias.startsWith(r.alias) &&
          (!/^(图片|视频|音频)\d+$/.test(r.alias) || o.alias === r.alias),
      ),
      "参考别名冲突 @" + r.alias + "，请修改后提交",
    );
    const parent = db.tasks.find(
      (t) => t.project === p.id && t.result === r.id && f.type === "video",
    );
    const source = parent && p.nodes.find((o) => o.id === parent.node);
    if (source && source !== n && source.order < n.order && n.managed)
      need(
        source.adopt === parent.id && !source.stale,
        "请先确认采用上一段视频",
      );
  }
  const scan = References.scan(d, rows);
  need(
    !scan.issues.length,
    "提示词引用不匹配，请检查 @" + (scan.issues[0]?.word || ""),
  );
  if (n.managed && d.type === "video") {
    for (const r of rows)
      need(
        scan.tokens.some((t) => t.id === r.id),
        "提示词漏引 @" + r.alias + "，请说明用途",
      );
    const first = [...new Set(scan.tokens.map((t) => t.id))];
    need(
      rows.every((r, i) => first[i] === r.id),
      "提示词首次引用顺序与素材不一致，请重新排序",
    );
    if (n.feed?.some((k) => asset(k)?.type === "video"))
      need(
        /承接|延续|沿用|保持|衔接|接续|延用|参考|接着|follow|continu/i.test(
          d.prompt,
        ),
        "请说明上一段参考视频的承接用途",
      );
  }
  need(!n.stale, "上游有变动，请先复核引用");
  for (const src of flowInputs(p, n)) {
    const t = flowSource(p, src);
    need(t && n.d.refs.includes(t.result), "上游镜头未出片或引用缺失");
    need(
      !src.stale && (asset(t.result)?.type !== "video" || src.adopt === t.id),
      "请先确认采用上一段视频",
    );
  }
}
function linkFlow(p, a, b) {
  need(a && b && a !== b, "请选择两个不同节点");
  need(!b.asset, "参考素材仅能作为输入，请从右侧连接至分镜");
  const pairs = flowLinks(p),
    visited = new Set();
  function reaches(id) {
    if (id === a.id) return true;
    if (visited.has(id)) return false;
    visited.add(id);
    return pairs.some(([k, v]) => k === id && reaches(v));
  }
  need(!reaches(b.id), "不能建立循环依赖");
  if (pairs.some(([u, v]) => u === a.id && v === b.id)) return;
  if (a.asset && !b.note) {
    const f = asset(a.asset);
    need(f && !f.trash && !f.missing, "缺少参考文件");
    need(
      f.type === "image" || (b.d.type === "video" && b.d.mode !== "frames"),
      "媒体类型不匹配",
    );
    if (!b.d.refs.includes(a.asset)) {
      if (b.managed) {
        const rr = resources(p).filter((r) => r.file === a.asset);
        need(rr.length === 1, "请先在素材库选择唯一角色和版本");
        shelfBind(p, b, rr);
      } else {
        b.d.refs.push(a.asset);
        if (b.d.type === "image") b.d.imageMode = "edit";
      }
    }
    b.sources ??= {};
    b.sources[a.asset] = a.id;
  } else {
    if (!a.note && !b.note)
      need(
        a.d.type === "image" || (b.d.type === "video" && b.d.mode !== "frames"),
        "视频只能连接到普通视频分镜",
      );
    (p.edges ??= []).push([a.id, b.id]);
  }
  flowSync(p);
}
function cutFlow(p, a, b) {
  p.edges = (p.edges || []).filter((e) => !(e[0] === a.id && e[1] === b.id));
  if (b.dep?.shot_id === shotId(a)) b.dep = null;
  const k = a.asset || flowSource(p, a)?.result;
  if (k && b.d?.refs.includes(k)) {
    const binding = b.bindingsAI?.find((x) => recordAI(p, x)?.file === k);
    if (binding) shelfBind(p, b, [recordAI(p, binding)]);
    else detachRef(b.d, k);
    if (b.sources) delete b.sources[k];
    if (b.feed) b.feed = b.feed.filter((x) => x !== k);
  }
  flowSync(p);
}
function flowLayout(p) {
  const shots = shotsOf(p),
    lanes = [],
    used = new Set(),
    pairs = flowLinks(p);
  const work = [...shots];
  while (work.length) {
    let i = work.findIndex(
      (n) =>
        !pairs.some(([a, b]) => n.id === b && work.some((x) => x.id === a)),
    );
    const n = work.splice(Math.max(0, i), 1)[0];
    let lane = lanes.find((l) =>
      pairs.some(([a, b]) => l.at(-1).id === a && n.id === b),
    );
    if (!lane) lanes.push((lane = []));
    lane.push(n);
  }
  const inputs = (n) => n.d.refs.filter((k) => !n.feed?.includes(k));
  const start =
    200 +
    Math.max(1, ...lanes.map((l) => Math.ceil(inputs(l[0]).length / 4))) * 181;
  let y = 120;
  for (const lane of lanes) {
    const top =
      Math.ceil(
        Math.max(0, ...lane.slice(1).map((n) => inputs(n).length)) / 3,
      ) *
        215 +
      50;
    let x = start,
      h = 0;
    for (const [i, n] of lane.entries()) {
      n.lane = lanes.indexOf(lane);
      n.x = x;
      n.y = y + top;
      n.sources = {};
      const [w, r] = (n.d.type === "video" ? n.d.ratio : n.d.shape || "")
        .split(":")
        .map(Number);
      h = Math.max(
        h,
        mediaWidth(n) * (r / w || 1.78) + 340,
        i ? 0 : Math.min(4, inputs(n).length) * 215,
      );
      for (const [j, k] of inputs(n).entries()) {
        let a = p.nodes.find((o) => o.asset === k && !used.has(o.id));
        if (!a) {
          a = { id: uid(), asset: k, proxy: true };
          p.nodes.push(a);
        }
        used.add(a.id);
        n.sources[k] = a.id;
        const f = asset(k);
        a.mediaWidth = Math.max(
          70,
          Math.min(165, 146 * ((f?.width || 1) / (f?.height || 1))),
        );
        a.x = i ? x + (j % 3) * 181 : x - 90 - (1 + Math.floor(j / 4)) * 181;
        a.y = i ? n.y - 215 * (1 + Math.floor(j / 3)) : n.y + (j % 4) * 215;
      }
      x += Math.max(560, cardWidth(n) + 86);
    }
    y += top + h + 120;
  }
  p.nodes = p.nodes.filter((o) => !o.proxy || used.has(o.id));
  for (const a of p.nodes.filter(
    (o) => o.note || (o.asset && !used.has(o.id)),
  )) {
    a.x = 120;
    a.y = y;
    y += Math.max(300, estimateHeight(a) + 90);
  }
}
function flowStatus(t) {
  return (
    '<div class="flowBusy" role="status"><span></span><b>' +
    esc(taskLabel(t)) +
    "</b><small>等待成片 · 可继续编辑</small></div>"
  );
}

actions150.recheckFlow = async () => {
  const p = P(),
    n = selected(),
    src = n.dep && findShot(p, n.dep.shot_id);
  if (src) need(src.adopt && !src.stale, "请先确认上游成片");
  if (
    !(await askStudio(
      "确认更新后的参考？",
      "请核对上游版本、声音和衔接动作。本操作不会提交生成。",
      "已核对",
    ))
  )
    return;
  if (src) n.dep.result_version_id = src.adopt;
  n.stale = false;
  flowSync(p);
  board();
  await save();
};
// Overlay the original textarea only while it is not being edited. Keep native IME, selection and undo.
function alignMentionLayer(t) {
  const box = t.cover,
    st = getComputedStyle(t);
  Object.assign(box.style, {
    left: t.offsetLeft + t.clientLeft + "px",
    top: t.offsetTop + t.clientTop + "px",
    width: t.clientWidth + "px",
    height: t.clientHeight + "px",
    padding: st.padding,
    font: st.font,
    fontSize: st.fontSize,
    fontFamily: st.fontFamily,
    fontWeight: st.fontWeight,
    lineHeight: st.lineHeight,
    letterSpacing: st.letterSpacing,
    wordSpacing: st.wordSpacing,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    wordBreak: st.wordBreak,
    tabSize: st.tabSize,
  });
  box.scrollTop = t.scrollTop;
}
let pendingPromptFrame;
document.addEventListener("input", (e) => {
  if (
    !e.target.matches?.(
      ".shotDeck textarea,.inspector textarea[data-field=prompt]",
    )
  )
    return;
  cancelAnimationFrame(pendingPromptFrame);
  pendingPromptFrame = requestAnimationFrame(paintFlow);
});
function paintMentions(t) {
  if (!t.isConnected || !canvas()) return;
  const d = t.dataset.shot
    ? P().nodes.find((x) => x.id === t.dataset.shot)?.d
    : D();
  if (
    !d ||
    (!t.value.includes("@") && !riskWords(t.value).length) ||
    !t.offsetWidth ||
    !t.offsetHeight ||
    document.activeElement === t
  ) {
    t.cover?.remove();
    t.classList.remove("flowCovered");
    return;
  }
  const { tokens, issues } = References.scan(
    { ...d, prompt: t.value },
    References.list(d, asset),
  );
  for (const x of issues)
    tokens.push({
      start: x.start,
      text: t.value.slice(x.start, x.end),
      warning: true,
    });
  for (const x of riskWords(t.value))
    if (
      !tokens.some(
        (o) =>
          o.start < x.index + x[0].length && x.index < o.start + o.text.length,
      )
    )
      tokens.push({ start: x.index, text: x[0], warning: true });
  tokens.sort((a, b) => a.start - b.start);
  if (!tokens.length) {
    t.cover?.remove();
    t.classList.remove("flowCovered");
    return;
  }
  // Scope the mirror to the same scrolling container as its textarea.
  if (!t.parentElement.classList.contains("promptViewport")) {
    const frame = document.createElement("div");
    frame.className = "promptViewport";
    t.before(frame);
    frame.append(t);
    new ResizeObserver(() => {
      if (t.isConnected && t.cover?.isConnected) alignMentionLayer(t);
    }).observe(t);
  }
  const box = (t.cover ||= document.createElement("div"));
  if (!box.isConnected) {
    box.className = "flowText";
    box.setAttribute("aria-hidden", "true");
    t.after(box);
  }
  alignMentionLayer(t);
  let i = 0,
    html = "";
  for (const token of tokens) {
    html +=
      esc(t.value.slice(i, token.start)) +
      (token.warning
        ? '<span style="color:#cf2336;background:#ffebee">' +
          esc(token.text) +
          "</span>"
        : '<span data-act="preview" title="查看参考素材" data-id="' +
          esc(token.id) +
          '">' +
          esc(token.text) +
          "</span>");
    i = token.start + token.text.length;
  }
  box.innerHTML = html + esc(t.value.slice(i));
  box.scrollTop = t.scrollTop;
  t.classList.add("flowCovered");
}
function paintFlow() {
  if (!canvas()) return;
  for (const t of many(
    ".shotDeck textarea,.inspector textarea[data-field=prompt]",
  ))
    paintMentions(t);
}
document.addEventListener("focusin", (e) => {
  if (e.target.cover) {
    e.target.classList.remove("flowCovered");
    e.target.cover.remove();
  }
});
document.addEventListener("focusout", (e) => {
  if (
    e.target.matches?.(
      ".shotDeck textarea,.inspector textarea[data-field=prompt]",
    )
  )
    requestAnimationFrame(() => paintMentions(e.target));
});
document.addEventListener(
  "scroll",
  (e) => {
    if (e.target.cover) e.target.cover.scrollTop = e.target.scrollTop;
  },
  true,
);
window.addEventListener("resize", () => requestAnimationFrame(paintFlow));
document.addEventListener("click", () => requestAnimationFrame(paintFlow));

function refImages(n) {
  return (n.d?.refs || []).filter(
    (k) => !n.feed?.includes(k) && asset(k)?.type === "image",
  );
}
function foldedImages(n) {
  const keys = refImages(n);
  return n.foldRefs && keys.length >= 6 ? keys : [];
}
function nearby(nodes, n, k) {
  const candidates = nodes.filter((o) => o !== n && o.asset === k);
  return (
    candidates.find((o) => o.id === n.sources?.[k]) ||
    candidates.sort(
      (a, b) =>
        Math.hypot(a.x - n.x, a.y - n.y) - Math.hypot(b.x - n.x, b.y - n.y),
    )[0]
  );
}
function flowDisplay(p, keyed = false) {
  const hidden = new Set(),
    visible = new Set(),
    groups = [];
  for (const n of shotsOf(p)) {
    const keys = foldedImages(n);
    for (const k of n.d.refs) {
      const src = nearby(p.nodes, n, k);
      if (src) (keys.includes(k) ? hidden : visible).add(src.id);
    }
    if (keys.length)
      groups.push(
        '<button class="refBundle" data-act="bundle" data-id="' +
          esc(n.id) +
          '" style="left:' +
          (n.bundle?.x ?? n.x - 198) +
          "px;top:" +
          (n.bundle?.y ?? n.y + 32) +
          'px"><div>' +
          keys
            .slice(0, 4)
            .map((k) => canvasMedia(asset(k)))
            .join("") +
          "</div><b>参考图组 · " +
          keys.length +
          " 张</b>展开</button>",
      );
  }
  for (const pair of p.edges || []) for (const id of pair) visible.add(id);
  if (keyed)
    return {
      cards: p.nodes.filter((o) => !hidden.has(o.id) || visible.has(o.id)),
      groups,
    };
  return (
    p.nodes
      .filter((o) => !hidden.has(o.id) || visible.has(o.id))
      .map(drawCard)
      .join("") + groups.join("")
  );
}
actions150.bundle = async (id) => {
  const n = P().nodes.find((o) => o.id === id);
  if (!n) return;
  n.foldRefs = !n.foldRefs;
  P().sel = id;
  board();
  icons();
  await save();
};
