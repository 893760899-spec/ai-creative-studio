const $ = (s) => document.querySelector(s),
  esc = (s) =>
    String(s ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
const uid = () => crypto.randomUUID(),
  ico = (n) => `<i data-lucide="${n}"></i>`,
  icons = () => {
    document.querySelectorAll(".tools select:not([hidden])").forEach((t) => {
      t.hidden = true;
      const k = t.dataset.field;
      t.insertAdjacentHTML(
        "afterend",
        btn(
          "pickOption",
          (k === "tier" ? "清晰度 " : "") +
            (t.selectedOptions[0]?.text || "请选择"),
          {
            model: "box",
            type: "sparkles",
            resolution: "monitor",
            tier: "scan-line",
            mode: "images",
          }[k],
          "choice " + t.className,
          k,
        ),
      );
    });
    lucide.createIcons();
    grow($(".composer textarea"));
  };
const btn = (act, name = "", icon = "", cls = "", id = "", tip = "") =>
  `<button class="${cls}" data-act="${act}" data-id="${esc(id)}" title="${esc(tip || name)}">${icon ? ico(icon) : ""}${esc(name)}</button>`;
const sq = (act, icon, id, tip) => btn(act, "", icon, "square plain", id, tip);
const modal = $("#modal"),
  gap = '<span class="space"></span>';
let state,
  db,
  search = "",
  draftTimer,
  toastTimer,
  basket = [],
  working = false;
const P = () => state.projects.find((p) => p.id === state.current[state.mode]),
  canvas = () => state.mode === "canvas";
const asset = (k) => db.assets.find((f) => f.id === k),
  task = (k) => db.tasks.find((t) => t.id === k),
  local = (k) => "aimedia://media/" + k;
const selected = () => P().nodes.find((n) => n.id === P().sel);
const D = () => (canvas() ? selected()?.d : P().draft);
const list = (n) =>
  db.tasks.filter((t) => t.project === P().id && t.node === n.id);
const versions = (n) => [
  ...(n.origin && task(n.origin) ? [task(n.origin)] : []),
  ...list(n),
];
const chosen = (n) => versions(n).find((t) => t.result && t.id === n.adopt);
const visible = (n) =>
  chosen(n) ||
  versions(n)
    .filter((t) => t.result)
    .at(-1);
const result = (n) => n.asset || visible(n)?.result;
const version = (n, t) => "V" + (versions(n).indexOf(t) + 1);
const names = { video: "视频", image: "图片", audio: "音频" };
const pretty = (m) =>
  imageProfile(m)?.alias ||
  m
    ?.replace("seedance-", "Seedance ")
    .replace("-flash", " Flash")
    .replace("gpt-image-", "GPT Image ") ||
  "未配置模型";
function draft(type = "video") {
  return {
    type,
    prompt: "",
    mode: "reference",
    refs: [],
    model: db.models[type][0] || "",
    ratio: "16:9",
    seconds: 5,
    resolution: "720p",
    audio: true,
    size: "",
  };
}
function project(mode) {
  return {
    id: uid(),
    mode,
    lightChat: mode === "chat",
    uploadPolicy: db.cos ? "cosFirst" : "public",
    name: mode === "chat" ? "新对话" : "新画布",
    nodes: [],
    draft: draft(),
    x: 35,
    y: 45,
    z: 1,
    sel: null,
    serial: 0,
  };
}
async function api(name, arg) {
  const r = await studio.invoke(name, arg);
  if (r.error) throw Error(r.error);
  return r.value;
}
function toast(text) {
  const el = $("#toast");
  (modal.open ? modal : document.body).append(el);
  el.hidden = false;
  el.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 4000);
}
function close() {
  stopInline();
  releasePlayers(modal);
  libObserver?.disconnect();
  $("#toast").hidden = true;
  document.body.append($("#toast"));
  modal.close();
  modal.innerHTML = "";
}
modal.oncancel = (e) => {
  if (archiveBusy) {
    e.preventDefault();
    return;
  }
  e.preventDefault();
  close();
};
function show(title, html, wide = false) {
  close();
  modal.className = wide ? "wide" : "";
  modal.innerHTML = `<h3 class="row">${esc(title)}${sq("close", "x", "", "关闭")}</h3>${html}`;
  modal.showModal();
  icons();
}
function confirmProjectRemoval(p) {
  return new Promise((resolve) => {
    const box = document.createElement("dialog");
    box.className = "pmConfirm removeProject";
    box.id = "projectDeletion";
    box.innerHTML =
      "<b>删除「" +
      esc(p.name) +
      '」？</b><p>默认仅移除项目和布局，保留素材与任务记录。</p><label><input type="checkbox" id="purgeProject">同时永久删除本项目的所有素材、成品视频、任务记录与本地项目文件夹（不可恢复）</label><small hidden>将清理独占参考素材、所有成片版本、缩略图、项目导出及专属目录。公共库、跨项目共用文件和项目目录外的手动下载会保留。</small><form method="dialog" class="row">' +
      gap +
      '<button autofocus value="cancel">取消</button><button class="purple" value="yes">删除项目</button></form>';
    const input = box.querySelector("input"),
      go = box.querySelector("[value=yes]");
    go.id = "confirmDeletion";
    input.onchange = () => {
      go.classList.toggle("purple", !input.checked);
      go.classList.toggle("permanent", input.checked);
      go.textContent = input.checked ? "彻底删除" : "删除项目";
      box.querySelector("small").hidden = !input.checked;
    };
    box.onclose = () => {
      box.remove();
      resolve(box.returnValue === "yes" ? input.checked : null);
    };
    document.body.append(box);
    box.showModal();
  });
}
function save() {
  if (drag) {
    deferViewSave();
    return Promise.resolve();
  }
  clearTimeout(viewTimer);
  rememberCanvas();
  for (const p of state.projects) if (p.agent || p.plan) revision(p);
  indexCache = null;
  clearTimeout(draftTimer);
  return api("save", state);
}
function nav() {
  state.light ??= true;
  document.body.classList.toggle("night", !state.light);
  $("#connection").innerHTML =
    `<span class="dot ${db.configured.length ? "on" : ""}"></span>${["video", "image"].map((k) => names[k] + (db.configured.includes(k) ? "已配置" : "未配置")).join(" · ")}`;
  $("#nav").innerHTML =
    btn("chat", "对话创作", "message-square", canvas() ? "plain" : "active") +
    btn("canvas", "无限画布", "infinity", canvas() ? "active" : "plain") +
    btn("sOpen", "素材库", "folder-open", "plain") +
    "<hr>" +
    btn("new", canvas() ? "新建画布" : "新建对话", "plus", "new") +
    `<label class="row search">${ico("search")}<input id="search" value="${esc(search)}" placeholder="搜索${canvas() ? "画布" : "对话"}"></label><div class="label">${canvas() ? "画布项目" : "历史对话"}</div><div class="navlist"></div>` +
    btn("more", "更多", "ellipsis", "plain quick");
  navList();
  icons();
}
function navList() {
  $(".navlist").innerHTML =
    state.projects
      .filter(
        (p) =>
          p.mode === state.mode &&
          p.name.toLowerCase().includes(search.toLowerCase()),
      )
      .map(
        (p) =>
          `<div class="line ${p === P() ? "active" : ""}" tabindex="0" data-act="open" data-id="${p.id}">${ico(canvas() ? "panels-top-left" : "message-circle")}<span class="clip" title="${esc(p.name)}">${esc(p.name)}</span>${sq("rename", "pencil", p.id, "重命名")}${sq("delete", "trash-2", p.id, "删除")}</div>`,
      )
      .join("") || '<p class="hint">没有匹配的项目</p>';
  icons();
}
function media(id, full = false) {
  const f = asset(id);
  if (!f) return ico("clapperboard");
  if (f.missing) return poster(f);
  if (!full && f.type !== "audio") return poster(f);
  const src = local(id);
  if (f.type === "audio" && !full) return ico("music");
  return f.type === "image"
    ? `<img draggable="false" class="${full ? "media" : ""}" src="${src}" alt="${esc(f.name)}" data-act="preview" data-id="${id}">`
    : `<${f.type} preload="metadata" src="${src}" ${full ? 'class="media" controls' : "muted"}></${f.type}>`;
}
function strip(d, read = false) {
  if (!read) References.sync(d, asset);
  return `<div class="strip">${d.refs.map((k, i) => `<div class="thumb" draggable="${!read}" data-act="preview" data-id="${k}" title="${esc(asset(k)?.name || "素材缺失")}">${media(k)}<em>${d.type === "video" && d.mode === "frames" ? ["首帧", "尾帧"][i] || "多余" : esc(refName(d, k))}</em>${read ? "" : (asset(k)?.type === "image" ? btn("pin", "", d.pins?.includes(k) ? "lock" : "lock-open", "pin " + (d.pins?.includes(k) ? "locked" : ""), k, d.pins?.includes(k) ? "解锁参考图" : "锁定参考图，生成后继续保留") : "") + (d.pins?.includes(k) ? "" : sq("remove", "x", k, "移除"))}</div>`).join("")}${read ? "" : btn("pick", "本地导入", "plus", "add") + btn("choose", "素材库", "folder-open", "add")} </div>`;
}
const ratios = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"];
function nearest(w, h) {
  const score = (r) => {
    const [a, b] = r.split(":");
    return Math.abs(Math.log((w * b) / (h * a)));
  };
  return ratios.reduce((best, r) => (score(r) < score(best) ? r : best));
}
async function resolveRatio(d) {
  for (const k of d.refs) {
    const f = asset(k);
    if (!f || f.type === "audio") continue;
    const ratio = await new Promise((done) => {
      const video = false,
        el = document.createElement("img");
      let settled = false;
      const stop = (r) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        el.removeAttribute("src");
        done(r);
      };
      const timer = setTimeout(() => stop(null), 4000);
      el.onerror = () => stop(null);
      el[video ? "onloadedmetadata" : "onload"] = () => {
        const w = el.videoWidth || el.naturalWidth,
          h = el.videoHeight || el.naturalHeight;
        stop(w && h ? nearest(w, h) : null);
      };
      if (video) el.preload = "metadata";
      el.src = f.type === "video" ? "aistudio://thumb/" + k : local(k);
    });
    if (ratio)
      return {
        ratio,
        source:
          "取自 " + References.list(d, asset).find((x) => x.id === k).label,
      };
  }
  return { ratio: "16:9", source: "未读取到画面，默认" };
}
function durationButton(d) {
  if (d.seconds === -1 && !canMatch(d)) d.seconds = 5;
  return (
    '<button class="time-toggle" type="button" popovertarget="duration" title="设置视频时长">' +
    ico("clock-3") +
    "<span>" +
    timeLabel(d.seconds) +
    "</span>" +
    ico("chevron-down") +
    "</button>"
  );
}
function timeLabel(n) {
  return n < 0 ? "自动" : n + " 秒";
}
function canMatch(d) {
  return d.mode !== "extend" && d.refs.some((k) => asset(k)?.type === "video");
}
const panel = document.createElement("div");
panel.id = "duration";
panel.popover = "auto";
panel.setAttribute("aria-label", "视频时长");
document.body.append(panel);
panel.innerHTML =
  '<div class="row"><b>视频时长</b>' +
  gap +
  '<button aria-label="减少一秒" data-step="-1">' +
  ico("minus") +
  '</button><output></output><button aria-label="增加一秒" data-step="1">' +
  ico("plus") +
  '</button></div><input type="range" aria-label="视频时长（秒）" min="4" max="30" step="1"><div class="row ends"><small>4 秒</small>' +
  gap +
  '<small>30 秒</small></div><div class="presets">' +
  [5, 10, 15, 20, 30]
    .map((n) => '<button data-time="' + n + '">' + n + "s</button>")
    .join("") +
  '</div><button class="match" data-time="-1">匹配参考视频 · 预扣 30 秒</button>';
const range = panel.querySelector("input");
function syncDuration() {
  const d = D(),
    n = d.seconds;
  panel.querySelector("output").textContent = timeLabel(n);
  $(".time-toggle span").textContent = timeLabel(n);
  range.value = n < 0 ? 5 : n;
  range.setAttribute("aria-valuetext", timeLabel(n));
  range.style.setProperty("--filled", ((range.value - 4) / 26) * 100 + "%");
  panel.querySelector(".match").hidden = !canMatch(d);
  panel
    .querySelectorAll("[data-time]")
    .forEach((b) => b.classList.toggle("active", Number(b.dataset.time) === n));
  panel.querySelector('[data-step="-1"]').disabled = n === 4;
  panel.querySelector('[data-step="1"]').disabled = n === 30;
}
function setDuration(n) {
  const d = D();
  d.seconds = n === -1 && canMatch(d) ? -1 : Math.max(4, Math.min(n, 30));
  syncDuration();
  if ($("#estimate")) $("#estimate").textContent = estimate(d);
  if (canvas()) syncShot();
  clearTimeout(draftTimer);
  draftTimer = setTimeout(save, 140);
}
range.oninput = () => setDuration(Number(range.value));
panel.onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.time) setDuration(Number(b.dataset.time));
  else
    setDuration((D().seconds < 0 ? 5 : D().seconds) + Number(b.dataset.step));
};
function positionPanel() {
  if (!panel.matches(":popover-open")) return;
  const anchor = panel.deckAnchor?.isConnected
    ? panel.deckAnchor
    : $(".time-toggle");
  if (!anchor) {
    panel.hidePopover();
    return;
  }
  const b = anchor.getBoundingClientRect();
  panel.style.left =
    Math.max(
      12,
      Math.min(
        innerWidth - panel.offsetWidth - 12,
        b.left + b.width / 2 - panel.offsetWidth / 2,
      ),
    ) + "px";
  panel.style.top =
    (b.top > panel.offsetHeight + 18
      ? b.top - panel.offsetHeight - 9
      : b.bottom + 9) + "px";
}
panel.addEventListener("beforetoggle", (e) => {
  if (e.newState === "open") {
    syncDuration();
    queueMicrotask(positionPanel);
  }
});
panel.addEventListener("toggle", () => {
  if (!panel.matches(":popover-open")) panel.deckAnchor = null;
  positionPanel();
});
window.addEventListener("resize", positionPanel);
document.addEventListener("scroll", positionPanel, true);

function controls(d, again = false) {
  if (d.type === "image") d.imageMode = d.refs.length ? "edit" : "text";
  if (panel.matches(":popover-open")) panel.hidePopover();
  if (d.type === "video" && d.ratio === "auto")
    queueMicrotask(async () => {
      const hint = $("#ratioHint");
      if (!hint) return;
      const r = await resolveRatio(d);
      if (hint.isConnected) hint.textContent = r.source + " · " + r.ratio;
    });
  const video = d.type === "video",
    models = db.models[d.type];
  if (!models.includes(d.model) && !selected()?.managed)
    d.model = models[0] || "";
  if (!video && d.shape) d.size = pixels(d);
  if (!qualities(d.model).includes(d.resolution)) d.resolution = "720p";
  const select = (field, items, label, cls = "") =>
    `<select class="${cls}" data-field="${field}" aria-label="${label}" title="${label}">${items
      .map((item) => {
        const [v, n] = Array.isArray(item) ? item : [item, item];
        return `<option value="${esc(v)}" ${v === d[field] ? "selected" : ""}>${esc(n)}</option>`;
      })
      .join("")}</select>`;
  return `${bindingChip(d)}${!canvas() && P().backup ? btn("restore", "切换回上份草稿", "undo", "mini") : ""}${strip(d)}
 <div id="reviewIssue" role="alert" hidden></div><div id="suggest"></div><div class="promptbar"><small>${video ? "拖入或粘贴素材" : d.imageMode === "edit" ? "1–16 张图片 · 直接提交，不公开" : "不带图为文生图 · 添加图片自动图生图"} </small>${gap}${btn("products", "商品", "package", "plain")}${P().lightChat ? "" : btn("mentions", "引用", "at-sign", "plain")}${btn("star", "收藏", "star", "plain") + btn("favorites", "提示词库", "book-open", "plain")}</div>
 <textarea data-field="prompt" placeholder="${video ? "描述主体、动作和镜头变化，输入 @ 引用素材…" : d.imageMode === "edit" ? "描述要保留的细节和需要修改的部分…" : "描述想要生成的图片、构图与光线…"}">${esc(d.prompt)}</textarea>
 <div class="tools">${select(
   "type",
   [
     ["video", "生成视频"],
     ["image", "生成图片"],
   ],
   "创作类型",
 )}
 ${select("model", models.length ? models.map((m) => [m, pretty(m) + (video ? "" : " · " + tier(m))]) : [["", "未配置模型"]], "模型", "full")}
 ${
   video
     ? select(
         "mode",
         [
           ["reference", "常规参考"],
           ["frames", "首尾帧"],
           ["edit", "视频编辑"],
           ["extend", "视频延长"],
         ],
         "参考模式",
       ) +
       formatButton(d) +
       (d.ratio === "auto" ? '<small id="ratioHint">读取画幅…</small>' : "") +
       durationButton(d) +
       select("resolution", qualities(d.model), "清晰度") +
       `<label class="switch" title="生成视频声音">${ico(d.audio ? "volume-2" : "volume-x")}${d.audio ? "有声" : "静音"}<input role="switch" aria-label="生成声音" type="checkbox" data-field="audio" ${d.audio ? "checked" : ""}></label>`
     : shapeControls(d) +
       btn("quantity", "数量 " + (d.count || 1) + " 张", "copy", "choice")
 }
 <small id="estimate" title="按参考价预估，以平台账单为准">${estimate(d)}</small>${btn(models.length ? "send" : "settings", models.length ? (again ? "重新生成" : "生成" + names[d.type]) : "配置 API", models.length ? "play" : "key-round", "purple")}</div>`;
}
const art = `<div class="studioMark" aria-hidden="true"><svg width="32" height="32" viewBox="0 0 32 32" fill="none">
      <rect x="4" y="7" width="18" height="14" rx="3.5" stroke="#F4F4F6" stroke-opacity="0.32" stroke-width="1.5" transform="rotate(-7 4 7)"/>
      <rect x="9" y="9" width="19" height="14.5" rx="3.5" fill="#F4F4F6" fill-opacity="0.12" stroke="#F4F4F6" stroke-width="1.6"/>
      <path d="M16.8 13.6L21.5 16.25L16.8 18.9V13.6Z" fill="#F4F4F6"/>
    </svg></div><svg viewBox="0 0 216 122" fill="none"><defs><linearGradient id="vio" x2="1" y2="1"><stop stop-color="#a692ff"/><stop offset="1" stop-color="#5531d2"/></linearGradient></defs><ellipse cx="108" cy="109" rx="81" ry="6" fill="#eae6ff"/><g transform="rotate(-13 84 62)"><rect x="30" y="18" width="114" height="80" rx="12" fill="#e4deff" stroke="#c0b2ff"/><circle cx="54" cy="38" r="9" fill="white"/><path d="M34 83L69 52L86 66L105 43L139 79V90H34Z" fill="#bbaeff"/></g><g transform="rotate(8 127 67)"><rect x="69" y="26" width="117" height="80" rx="14" fill="url(#vio)" stroke="white" stroke-width="3"/><path d="M119 51Q115 48 115 54V80Q115 85 120 82L142 69Q146 66 142 64Z" fill="white"/></g><path d="M180 2Q181 15 194 16Q181 17 180 30Q179 17 166 16Q179 15 180 2M17 57Q18 66 27 67Q18 68 17 77Q16 68 7 67Q16 66 17 57" fill="#9675ff"/></svg>`;
function empty() {
  return `<div class="empty">${art}<h2>今天想创作什么？</h2><p>从一句描述或一张参考图开始</p><div class="row">${btn("image", "生成图片", "image") + btn("video", "文字生视频", "video") + btn("photo", "图片生视频", "images")}</div></div>`;
}
function refName(d, k) {
  if (!asset(k)) return d.aliases?.[k] || "素材缺失";
  return (
    d.aliases?.[k] ||
    names[asset(k).type] +
      (d.refs.filter((x) => asset(x)?.type === asset(k).type).indexOf(k) + 1)
  );
}
function taskLinks(t) {
  if (
    !["cosFirst", "public"].includes(P().uploadPolicy) ||
    t.project !== P().id
  )
    return "";
  return (t.publicRefs || [])
    .filter(
      (k) =>
        asset(k)?.url &&
        asset(k).until > Date.now() &&
        asset(k).linkTask === t.id &&
        db.providers.some((s) => s.enabled && s.name === asset(k).site),
    )
    .map((k) =>
      btn(
        "jobLink",
        "复制直链 · " +
          (t.d.aliases?.[k] || "素材 " + (t.d.refs.indexOf(k) + 1)),
        "link-2",
        "mini",
        t.id + "|" + k,
      ),
    )
    .join("");
}
function status(t) {
  if (t.result && t.status === "已完成")
    return (
      '<div class="doneLine"><span>' +
      ico("circle-check") +
      " 已完成</span><time>" +
      esc(new Date(t.created).toLocaleString()) +
      "</time>" +
      gap +
      btn("jobDetails", "详情", "info", "plain", t.id) +
      "</div>"
    );

  const links = taskLinks(t);
  return `<div class="task">${["准备素材", "准备提交", "正在提交", "生成中", "排队中", "下载中"].includes(t.status) ? '<div class="meter"><progress max="100" ' + (t.progress != null ? 'value="' + t.progress + '"' : "") + "></progress>" + (t.progress != null ? t.progress + "%" : "处理中…") + "</div>" : t.status === "已完成" ? "100% " : ""}${links}${t.transfer?.length ? "<small>" + esc(t.transfer.join(" / ")) + "</small>" : ""}${t.saved ? "<small>已另存 " + esc(t.saved) + "</small>" : ""}${esc(t.notice)}<span class="tag">${esc(taskLabel(t))}</span> <small style="display:inline">${new Date(t.created).toLocaleString()}</small>${t.remote ? `<small>${esc(t.remote)}</small>` : ""}${t.error ? `<div class="${t.status === "准备素材" ? "hint" : "error"}">${esc(t.error)}</div>` : ""}${t.error && t.phase && t.status !== "准备素材" ? btn("diagnostic", "复制诊断", "clipboard", "mini", t.id) : ""}${["待查询", "下载中断"].includes(t.status) ? btn("resume", t.ready ? "重试下载" : "继续查询", "refresh-cw", "mini", t.id) : ""}</div>`;
}
function actions(k) {
  return (
    (asset(k)?.type === "video"
      ? btn("preview", "放大播放", "maximize-2", "mini largePlay", k)
      : "") +
    btn("export", "下载", "download", "mini", k) +
    btn("use", "视频参考", "film", "mini", k) +
    (asset(k)?.type === "image"
      ? btn("asImage", "图生图", "image-plus", "mini", k)
      : "") +
    btn("board", "发送到画布", "panels-top-left", "mini", k) +
    wb("eraseOne", "永久删除", k)
  );
}
function keepPlayers(el) {
  const saved = Array.from(
    el.querySelectorAll("video.media,audio.media,.picture video[controls]"),
  );
  return () => {
    for (const player of el.querySelectorAll(
      "video.media,audio.media,.picture video[controls]",
    )) {
      const at = saved.findIndex((v) => v.src === player.src);
      if (at >= 0) {
        const v = saved.splice(at, 1)[0];
        player.replaceWith(v);
      }
    }
  };
}
function gallery(items) {
  return (
    '<div class="gallery">' +
    items
      .map(
        (t) =>
          '<div data-task="' +
          t.id +
          '"><small>第 ' +
          t.number +
          " / " +
          t.d.count +
          " 张</small>" +
          status(t) +
          (t.result
            ? stillView(t.result) +
              btn("preview", "查看与下载", "expand", "mini", t.result)
            : "") +
          "</div>",
      )
      .join("") +
    "</div>"
  );
}
function renderFeed(bottom = false) {
  const restore = keepPlayers($("#feed"));

  const feed = $("#feed"),
    y = feed.scrollTop,
    ts = db.tasks.filter((t) => t.project === P().id);
  feed.innerHTML = ts.length
    ? ts
        .map((t) =>
          t.number > 1
            ? ""
            : `<div class="bubble">${t.d.refs.length ? strip(t.d, true) : ""}<div class="promptText">${esc(t.d.prompt)}</div><footer>${t.d.prompt.length > 120 || t.d.prompt.split("\n").length > 3 ? btn("fold", "展开全文", "chevron-down", "plain") : ""}${gap}${btn("copyPrompt", "复制", "copy", "plain", t.id, "复制完整提示词")}</footer></div><div class="reply" data-task="${t.id}"><div class="result"><div class="row"><b>${esc(pretty(t.d.model))}</b><small>${esc(summary(t.d))}</small></div>${t.group ? gallery(ts.filter((x) => x.group === t.group)) : status(t) + (t.result ? '<div class="screen">' + stillView(t.result) + "</div>" : "")}<div class="row wrap">${!t.group && t.result ? actions(t.result) : ""}${btn("reuse", "再次编辑", "pencil", "plain", t.id)}</div></div></div>`,
        )
        .join("")
    : empty();
  restore();
  feed.scrollTop = bottom ? feed.scrollHeight : y;
  if (bottom) {
    const last = feed.querySelector(".reply:last-child .media");
    const scroll = () => {
      if (last?.isConnected) feed.scrollTop = feed.scrollHeight;
    };
    if (last)
      last.addEventListener(
        last.tagName === "VIDEO" ? "loadedmetadata" : "load",
        scroll,
        { once: true },
      );
  }
  icons();
}
function summary(d) {
  return d.type === "image"
    ? (d.imageMode === "edit" ? "图生图 · " : "文生图 · ") +
        (d.size || "自动尺寸")
    : (d.seconds < 0 ? "自动" : d.seconds + " 秒") +
        " · " +
        d.resolution +
        " · " +
        (d.ratio === "auto" ? "自适应" : d.ratio);
}
function render() {
  resizeCards?.disconnect();
  nav();
  $("#view").innerHTML =
    `<div class="bar"><b class="clip">${esc(P().name)}</b><small>✓ 本机保存</small>${gap}${policyButton()}${canvas() ? canvasTools() : ""}</div>` +
    (canvas()
      ? ' <div class="canvas"><div class="plane"><div class="cineGrid"></div><div class="world"></div><div class="dock row"></div></div><div class="inspector"></div></div>'
      : `<div id="feed"></div><div class="composer">${controls(D())}</div><div class="foot">Enter 换行　·　Ctrl + Enter 生成　·　生成前将确认费用与素材上传</div>`);
  if (canvas()) board();
  else renderFeed(true);
  icons();
}
function transform() {
  paintView();
}
function zoom(r, x, y) {
  const p = P(),
    b = $(".plane");
  x ??= b.clientWidth / 2;
  y ??= b.clientHeight / 2;
  const z = Math.max(0.03, Math.min(8, p.z * r));
  p.x = x - ((x - p.x) * z) / p.z;
  p.y = y - ((y - p.y) * z) / p.z;
  p.z = z;
  scheduleView();
  deferViewSave();
}
function stillView(id) {
  const f = asset(id);
  return !f || f.type === "video" || f.missing
    ? '<div class="stillView" data-act="preview" data-id="' +
        esc(id) +
        '">' +
        poster(f) +
        "</div>"
    : media(id, true);
}
function inspect() {
  $(".node #suggest")?.remove();
  const n = selected(),
    el = $(".inspector");
  if (n?.asset && !asset(n.asset)) {
    el.innerHTML =
      poster(null) + btn("drop", "移除卡片", "trash-2", "mini", n.id);
    return;
  }
  if (!n) {
    el.innerHTML =
      '<h3>分镜设置</h3><p class="muted">选中分镜编辑参数，或从素材库添加参考图、视频和音频。</p>' +
      btn("shot", "新增分镜", "plus", "soft");
    icons();
    return;
  }
  const f = asset(n.asset),
    ts = versions(n).reverse();
  el.innerHTML =
    `<div class="row inspectHead">${ico(f ? "layers" : "clapperboard")}<h3>${f ? "素材详情" : esc(shotTitle(n))}</h3>${gap}${sq("connect", "link", n.id, "自定义连线")}${sq("drop", "trash-2", n.id, "移除卡片")}</div>` +
    (f
      ? `${stillView(f.id)}<p class="clip">${esc(f.name)}</p><div class="stack">${btn("replace", "替换素材卡", "replace", "", f.id) + btn("attach", "加入已有分镜", "link", "", f.id) + btn("from", "作为新分镜参考", "plus", "soft", f.id) + btn("link", "复制图片或素材直链", "link-2", "", f.id) + btn("export", "下载", "download", "", f.id)}</div>`
      : `<div class="label">参考素材与提示词</div>${ts[0]?.status === "待核对" ? '<p class="error">本次待核对。预览保留上次成片，请先核对账单。</p>' : ""}${panelAI(n)}${controls(n.d, ts.length > 0)}<p class="hint">修改仅作用于下次生成，已完成的版本会保留。</p>${ts.map((t) => "<hr><b>" + version(n, t) + " · " + esc(summary(t.d)) + '</b><p class="hint">' + esc(t.d.prompt) + "</p>" + status(t) + (t.result ? stillView(t.result) + `<div class="row wrap">${btn("adopt", n.adopt === t.id ? "已采用" : "采用", "check", "mini", t.id) + btn("compare", "对比", "columns-2", "mini", t.id) + btn("export", "下载", "download", "mini", t.result) + btn("from", "新镜头", "plus", "mini", t.result)}</div>` : "")).join("")}`);
  icons();
}
let drag;
function previewAsset(k) {
  stopInline();
  if (!asset(k) || asset(k).missing) return toast("文件缺失（可重定位或删除）");
  show(
    asset(k).name,
    media(k, true) +
      '<div class="row wrap">' +
      actions(k) +
      frameButtons(k) +
      btn("link", "复制直链", "link", "mini", k) +
      '</div><p class="hint" id="linkInfo"></p>',
    true,
  );
}
let tab = "image",
  choosing = false;
function favorites() {
  const list = state.favorites || [];
  show(
    "提示词收藏",
    list
      .map(
        (f) =>
          '<div class="fav"><p>' +
          esc(f.text) +
          '</p><div class="row">' +
          btn("insert", "插入提示词", "plus", "soft", f.id) +
          gap +
          sq("unstar", "trash-2", f.id, "删除收藏") +
          "</div></div>",
      )
      .join("") ||
      '<p class="muted">输入提示词后，点击「收藏」即可保存在本机。</p>',
  );
}
const policyNames = {
  cosFirst: "腾讯云优先",
  private: "仅腾讯云 COS",
  public: "允许临时站点",
  blocked: "禁止上传素材",
  unselected: "选择上传方式",
};
function policyButton() {
  const k = P().uploadPolicy || "unselected";
  return btn(
    "uploadPolicy",
    policyNames[k],
    k === "private" ? "shield-check" : k === "blocked" ? "shield-off" : "cloud",
    "plain uploadMode",
    "",
    "本项目的参考素材上传方式",
  );
}
function policyDialog() {
  return show(
    "本项目的素材上传方式",
    '<p class="hint">对当前项目的参考素材和手动获取直链生效。纯文字生成不经过素材站点。</p>' +
      '<div class="routeOptions">' +
      ["cosFirst", "private", "public", "blocked"]
        .map((k) => {
          const chosen = P().uploadPolicy === k;
          return (
            '<button data-act="setPolicy" data-id="' +
            k +
            '" ' +
            ' class="' +
            (chosen ? "selected" : "") +
            '">' +
            ico(
              k === "private"
                ? "shield-check"
                : k === "public"
                  ? "globe"
                  : k === "cosFirst"
                    ? "cloud"
                    : "shield-off",
            ) +
            "<span><b>" +
            policyNames[k] +
            "</b><small>" +
            (k === "cosFirst"
              ? db.cos
                ? "先使用 COS。上传或回读失败后自动尝试已勾选的公开站点，持链接者可读。"
                : "未配置 COS，直接使用已勾选的公开临时站点。"
              : k === "private"
                ? db.cos
                  ? "签名直链约 1 小时有效。失败后停止，不转到临时站点。"
                  : "请先在 API 设置中接入 COS。未配置时不能上传视频参考。"
                : k === "public"
                  ? db.cos
                    ? "仅使用已勾选的临时站点。持链接者可读取。"
                    : "使用已勾选的临时站点。持链接者可读，每次上传前确认。"
                  : "仅使用文字生成。禁止上传参考、图生图和手动获取直链。") +
            "</small></span>" +
            ico(chosen ? "check-circle" : "circle") +
            "</button>"
          );
        })
        .join("") +
      '</div><p class="hint">允许上传时，图生图原件直接提交给模型服务。私有存储仍需让模型读取素材。</p>' +
      '<div class="row">' +
      btn("settingsPage", "上传设置", "settings-2", "soft", "uploads") +
      gap +
      btn("close", "关闭") +
      "</div>",
  );
}
function showReviewIssue(message, index) {
  toast(message);
  const box = $("#reviewIssue");
  if (!box) return toast(message);
  box.hidden = false;
  box.innerHTML =
    ico("alert-circle") +
    "<span>" +
    esc(message) +
    "</span>" +
    sq("dismissReview", "x", "", "关闭提示");
  const row = document.querySelectorAll('.thumb[draggable="true"]')[index];
  if (row) {
    row.classList.add("badRef");
    row.scrollIntoView({ block: "nearest", inline: "center" });
  }
  icons();
  box.scrollIntoView({ block: "nearest" });
}
function fixMention(issue) {
  const t = $("textarea[data-field=prompt]");
  showReviewIssue(
    issue.reason + "，请选择要引用的素材，或将这处 @ 保留为普通文字。",
  );
  if (!t) return;
  t.focus();
  t.setSelectionRange(issue.start, issue.end);
  const matches = issue.ids.length ? issue.ids : null;
  suggest("", matches);
  const box = $("#suggest");
  box.dataset.issue = JSON.stringify(issue);
  box.insertAdjacentHTML(
    "afterbegin",
    btn("literal", "作为普通文字", "type", "mini"),
  );
  icons();
}
function reviewImage(row) {
  if (row.type === "audio") return ico("music");
  return poster(asset(row.id));
}
function confirmJob(d, review) {
  const video = d.type === "video",
    items = review.manifest;
  const title = video ? "生成视频" : items.length ? "图生图" : "文生图";
  const count = video ? 1 : d.count || 1;
  const mode = {
    reference: "常规参考",
    frames: "首尾帧",
    edit: "视频编辑",
    extend: "视频延长",
  }[d.mode];
  const meta = video
    ? [
        mode,
        d.seconds < 0 ? "自动时长" : d.seconds + " 秒",
        d.resolution,
        d.audio ? "有声" : "静音",
      ]
    : [tier(d.model), count + " 张", d.size || "自动尺寸"];
  const aspect = video ? d.ratio : d.shape && d.shape !== "auto" ? d.shape : "";
  const [w, h] = aspect ? aspect.split(":").map(Number) : [1, 1];
  const sample = items.find((x) => x.type !== "audio");
  const scale = Math.min(68 / w, 60 / h);
  const frame =
    '<div class="checkFrame" title="仅示意画幅，实际构图以生成结果为准"><div class="aspectSample" style="width:' +
    Math.round(w * scale) +
    "px;height:" +
    Math.round(h * scale) +
    'px">' +
    (sample && aspect ? reviewImage(sample) : ico("proportions")) +
    "</div><b>" +
    esc(aspect || "自动") +
    "</b></div>";
  const routes = {
    text: ["text", "纯文字提交", "只发送提示词和生成参数，不上传素材。"],
    direct: [
      "image",
      "原图直传",
      "图片原件直接提交给模型服务，不生成公开直链。",
    ],
    cosFirst: [
      "cloud",
      "腾讯云优先 · 失败后自动转公开直链",
      "每份素材先传到 COS。上传或回读失败才依次尝试下方站点，验证成功即停止。持链接者可查看素材，上传失败也可能留下副本。",
    ],
    private: [
      "shield-check",
      "腾讯云 COS · 仅私有",
      "模型通过约 1 小时有效的签名链接读取。持链接者可读，失败不转公开站点。",
    ],
    public: [
      "globe",
      "临时公开直链",
      "持链接者可读，失败也可能留下副本。按顺序尝试，验证成功即停止。",
    ],
  };
  const { kind, sites } = review.route;
  const [icon, route, info] = routes[kind];
  const cards = items
    .map(
      (x) =>
        '<div class="checkFile"><div class="checkThumb">' +
        reviewImage(x) +
        '</div><div class="checkNames"><div><b>' +
        esc(x.label) +
        "</b>" +
        (x.frame ? "<span>" + x.frame + "</span>" : "") +
        (x.pinned ? "<span>" + ico("lock") + " 已锁定</span>" : "") +
        "</div>" +
        '<strong title="@' +
        esc(x.alias) +
        '">@' +
        esc(x.alias) +
        '</strong><small title="' +
        esc(x.name) +
        '">' +
        esc(x.name) +
        "</small></div></div>",
    )
    .join("");
  const box = document.createElement("dialog");
  box.className = "confirmJob";
  box.id = "generationReview";
  box.setAttribute("aria-labelledby", "reviewTitle");
  box.innerHTML =
    '<form method="dialog"><div class="checkHead"><span>' +
    ico(video ? "clapperboard" : "image") +
    '</span><h3 tabindex="-1" autofocus id="reviewTitle">确认' +
    title +
    "</h3>" +
    gap +
    '<button class="closeCheck" aria-label="关闭" value="cancel">' +
    ico("x") +
    "</button></div>" +
    '<div class="checkContent"><div class="checkSpecs"><div><strong>' +
    esc(pretty(d.model)) +
    '</strong><div class="checkMeta">' +
    meta.map((v) => "<span>" + esc(v) + "</span>").join("") +
    "</div>" +
    (video && d.autoRatio
      ? "<small>自适应 · " +
        esc(d.ratioSource) +
        " → " +
        esc(d.ratio) +
        "</small>"
      : "") +
    "</div>" +
    frame +
    "</div>" +
    '<div class="reviewService">' +
    ico("globe") +
    "<span>" +
    esc(review.service.name) +
    " · " +
    esc(review.service.base) +
    "</span></div>" +
    (d.product
      ? '<div class="reviewService">' +
        ico("package") +
        "<span>" +
        esc(Catalog.format(d.product)) +
        " · 模板 V" +
        d.product.version +
        "</span></div>"
      : "") +
    (items.length
      ? '<div class="checkLabel"><b>参考素材</b><small>' +
        items.length +
        ' 份 · 按提交顺序</small></div><div class="checkFiles">' +
        cards +
        "</div>"
      : "") +
    '<details open class="checkPrompt"><summary>查看实际提交的提示词</summary><p>' +
    esc(review.resolved) +
    "</p></details>" +
    '<div class="checkRoute ' +
    kind +
    '">' +
    ico(icon) +
    "<div><b>" +
    route +
    "</b><p>" +
    info +
    "</p>" +
    (sites
      ? '<small class="checkSites">' +
        sites
          .map(
            (s) =>
              "<span>" +
              esc(
                s
                  .replace("（", " ")
                  .replace("）", "")
                  .replace(/(\d) (小时|天)/, "$1$2"),
              ) +
              "</span>",
          )
          .join("") +
        "</small>"
      : "") +
    "</div></div>" +
    "</div>" +
    (review.duplicate
      ? '<div class="checkRepeat"><label><input type="checkbox"> 相同提示词有待核对任务，我已核对账单，仍要再次计费生成</label></div>'
      : "") +
    "<footer><div><strong>" +
    esc(d.estimate || "以账单为准") +
    "</strong><small>" +
    (count > 1 ? "整批预估 · 逐张计费" : "实际费用以平台账单为准") +
    "</small></div>" +
    gap +
    '<button value="cancel">返回修改</button><button class="purple" value="go" ' +
    (review.duplicate ? "disabled" : "") +
    ">" +
    ico("play") +
    "确认生成" +
    (count > 1 ? " " + count + " 张" : "") +
    "</button></footer></form>";
  document.body.append(box);
  if (review.duplicate)
    box.querySelector("input").onchange = (e) => {
      box.querySelector("[value=go]").disabled = !e.target.checked;
    };
  return new Promise((resolve) => {
    box.onclose = () => {
      const ok =
        box.returnValue === "go" && !box.querySelector("[value=go]").disabled;
      if (box.contains($("#toast"))) document.body.append($("#toast"));
      box.remove();
      resolve(ok);
    };
    box.showModal();
    if (pendingGeneration) box.append($("#toast"));
    icons();
    for (const clip of box.querySelectorAll("video")) {
      const ready = () => clip.parentElement.classList.add("hasFrame");
      if (clip.readyState >= 2) ready();
      else clip.addEventListener("loadeddata", ready, { once: true });
    }
  });
}

function addRefs(ids) {
  if (!ids.length) return;
  touchMedia(ids);
  const target = D();
  if (target?.type === "image") {
    if (ids.some((k) => asset(k)?.type !== "image"))
      return toast("图生图只支持图片，其他素材可在素材库查看");
    if (new Set([...target.refs, ...ids]).size > 16)
      return toast("图生图最多使用 16 张参考图");
    target.imageMode = "edit";
    delete target.paused;
  }
  if (canvas()) {
    const n = selected();
    for (const k of ids)
      if (!P().nodes.some((o) => result(o) === k)) addNode(k);
    if (n?.d) {
      P().sel = n.id;

      n.d.refs = [...new Set([...n.d.refs, ...ids])];
    }
    board();
    fit();
  } else {
    D().refs = [...new Set([...D().refs, ...ids])];
    refreshControls();
  }
  save();
}
function setType(k) {
  const d = D();
  if (d.type !== k) {
    if (!d.type) return;
    const bound = References.scan(d, References.list(d, asset));
    if (!bound.issues.length) d.bindings = bound.tokens;
    d[d.type + "Refs"] = d.refs;
    d.refs = d[k + "Refs"] || [];
    if (k === "image" && d.imageMode !== "edit") d.refs = [];
    d.type = k;
    d.model = db.models[k][0] || "";
  }
}
function grow(t) {
  if (!t?.closest(".composer")) return;
  t.style.height = "auto";
  t.style.height = Math.min(148, Math.max(76, t.scrollHeight + 1)) + "px";
}
function refreshControls() {
  if (canvas()) {
    board();
  } else $(".composer").innerHTML = controls(D());
  icons();
}
let pendingGeneration = null;
function taskLabel(t) {
  if (!t) return "草稿";
  if (t.status === "准备素材")
    return t.phase?.startsWith("上传参考") ? t.phase : "准备中";
  if (t.status === "准备提交") return "准备中";
  if (t.status === "正在提交") return "提交中…";
  if (t.status === "生成中" && Number.isFinite(t.progress))
    return "生成中 " + t.progress + "%";
  return t.status;
}
function pendingFor(n) {
  return pendingGeneration?.pid === P().id && pendingGeneration.node === n?.id
    ? pendingGeneration.label
    : "";
}
function generationControls() {
  for (const b of document.querySelectorAll(
    "[data-act=send],[data-act=rerunWB],[data-act=sendShot]",
  )) {
    const id =
      b.closest(".shotNode")?.dataset.node ||
      (b.dataset.act === "sendShot" ? b.dataset.id : P().sel);
    const n = P().nodes?.find((x) => x.id === id);
    const t = n && list(n).find(flowBusy);
    const label = pendingFor(n) || (t ? taskLabel(t) : "");
    if (label) {
      if (!b.hasAttribute("data-before")) b.dataset.before = b.innerHTML;
      b.disabled = true;
      b.textContent = label;
      b.setAttribute("aria-busy", "true");
    } else if (b.hasAttribute("data-before")) {
      b.innerHTML = b.dataset.before;
      delete b.dataset.before;
      b.disabled = false;
      b.removeAttribute("aria-busy");
    }
  }
  const n = selected(),
    box = $(".inspector .inspectHead");
  if (box) {
    let line = $(".inspector .generationLive");
    if (!line) {
      line = document.createElement("div");
      line.className = "generationLive";
      line.role = "status";
      box.after(line);
    }
    const t = n && list(n).at(-1);
    line.textContent =
      pendingFor(n) ||
      (t ? taskLabel(t) + " " + (t.transferStep || t.error || "") : "");
    line.hidden = !line.textContent;
  }
}
function repaintGeneration() {
  generationControls();
  refreshQueue();
  if (canvas()) studioTools();
}
async function send() {
  const n = selected(),
    d = D();
  if (!d) return toast("请先选择分镜");
  if (pendingGeneration || (n && list(n).some(flowBusy)))
    return toast("分镜正在准备或生成中，请勿重复提交");
  const name =
    (n ? shotTitle(n) : P().name) + " · " + (d.resolution || names[d.type]);
  pendingGeneration = { pid: P().id, node: n?.id, label: "准备中…", name };
  try {
    toast((n && list(n).length ? "已发起重新生成：" : "已发起生成：") + name);
    repaintGeneration();
    await submitDraft();
  } catch (e) {
    toast(e.message || "提交失败，请检查参数");
    throw e;
  } finally {
    pendingGeneration = null;
    repaintGeneration();
  }
}
async function submitDraft() {
  const current = D(),
    p = P(),
    n = selected();
  if (!(await mediaCheck(current, p, n))) {
    if ($("#toast").hidden || $("#toast").textContent.startsWith("已发起"))
      toast("素材预检未完成，未提交");
    return;
  }
  gateAI(p, n);
  References.sync(current, asset);
  try {
    Catalog.validateTemplate(current);
  } catch (e) {
    return showReviewIssue(e.message);
  }
  if (!current.prompt.trim()) return toast("请先输入画面描述");
  const parsed = References.scan(current, References.list(current, asset));
  if (parsed.issues.length) return fixMention(parsed.issues[0]);
  if ($("#reviewIssue")) $("#reviewIssue").hidden = true;
  document
    .querySelectorAll(".badRef")
    .forEach((el) => el.classList.remove("badRef"));
  const snapshot = JSON.stringify(current);
  const d = structuredClone(current);
  d.estimate = estimate(d);
  if (d.type === "image") d.imageMode = d.refs.length ? "edit" : "text";
  else if (d.ratio === "auto") {
    const r = await resolveRatio(d);
    d.ratio = r.ratio;
    d.autoRatio = true;
    d.ratioSource = r.source;
  } else {
    delete d.autoRatio;
    delete d.ratioSource;
  }
  delete d.paused;
  delete d.videoRefs;
  delete d.imageRefs;
  delete d.resolved;
  await save();
  const args = { project: p.id, node: n?.id, d };
  const reviewed = await api("preview", args);
  if (snapshot !== JSON.stringify(D()) || p !== P() || n !== selected())
    return toast("草稿已更改，请重新确认");
  if (reviewed.issue) return showReviewIssue(reviewed.issue, reviewed.index);
  const rev = revision(p);
  if (!(await confirmJob(d, reviewed))) return toast("已取消，未提交");
  pendingGeneration.label = "提交中…";
  repaintGeneration();
  toast("正在提交：" + pendingGeneration.name);
  need(revision(p) === rev, "项目有修改，请重新审批");
  gateAI(p, n);
  if (snapshot !== JSON.stringify(D()) || p !== P() || n !== selected())
    return toast("草稿已更改，请重新确认");
  const k = await api("create", {
    ...args,
    confirmed: true,
    ticket: reviewed.ticket,
    operation:
      p.plan?.node === n?.id &&
      p.plan?.revision === rev &&
      p.plan?.expires > Date.now()
        ? p.plan.operation_id
        : uid(),
    approval: {
      revision: rev,
      confirmedAt: Date.now(),
      refs: n?.bindingsAI,
      previous: n?.dep,
      estimate: d.estimate,
    },
  });
  if (!k) return toast("未提交，请检查确认结果");
  if (p.mode === "chat") {
    if (p.name === "新对话") p.name = d.prompt.trim().slice(0, 22);
    if (JSON.stringify(p.draft) === snapshot) {
      const refs = p.draft.refs.filter((k) => p.draft.pins?.includes(k));
      p.draft = { ...p.draft, prompt: "", refs, bindings: [] };
    }
  }
  db = await api("info");
  await save();
  render();
}
function detachRef(d, k) {
  const items = References.list(d, asset);
  if (!items.some((x) => x.id === k) && d.aliases?.[k])
    items.push({ id: k, alias: d.aliases[k] });
  References.rewrite(d, items, new Map([[k, ""]]));
  d.refs = d.refs.filter((x) => x !== k);
  d.pins = d.pins?.filter((x) => x !== k);
  delete d.aliases?.[k];
  if (d.type === "image" && !d.refs.length) d.imageMode = "text";
  References.sync(d, asset);
}
async function act(a, id, el) {
  const sourceNode = el?.closest(".shotNode");
  if (sourceNode && P().sel !== sourceNode.dataset.node)
    chooseShot(sourceNode.dataset.node);
  if (Object.hasOwn(actions150, a)) return actions150[a](id, el);
  const p = P(),
    proj = state.projects.find((x) => x.id === id);
  switch (a) {
    case "dismissReview":
      $("#reviewIssue").hidden = true;
      document
        .querySelectorAll(".badRef")
        .forEach((row) => row.classList.remove("badRef"));
      return;
    case "diagnostic":
      await api("diagnostic", id);
      return toast("已复制阶段、耗时和错误码，不含原图、直链或密钥");
    case "uploadPolicy":
      return policyDialog();
    case "setPolicy":
      p.uploadPolicy = id;
      await save();
      close();
      $(".uploadMode").outerHTML = policyButton();
      icons();
      if ($("#reviewIssue")) $("#reviewIssue").hidden = true;
      return toast("当前项目 · " + policyNames[id]);
    case "chat":
    case "canvas":
      openDeckId = null;
      state.mode = a;
      search = "";
      break;
    case "new": {
      const j = project(state.mode);
      if (canvas())
        j.name =
          "新画布 " +
          (state.projects.filter((x) => x.mode === "canvas").length + 1);
      state.projects.unshift(j);
      state.current[state.mode] = j.id;
      search = "";
      break;
    }
    case "open":
      openDeckId = null;
      state.current[state.mode] = id;
      break;
    case "rename":
      return show(
        "重命名",
        `<input autofocus id="name" maxlength="80" value="${esc(proj.name)}"><div class="row">${gap}${btn("renameOk", "保存", "check", "purple", id)}</div>`,
      );
    case "renameOk":
      if (!$("#name").value.trim()) return toast("请输入名称");
      proj.name = $("#name").value.trim();
      close();
      break;
    case "delete": {
      const choice = await confirmProjectRemoval(proj);
      if (choice === null) return;
      stopInline();
      await save();
      const { report, db: fresh } = await api("deleteProject", {
        pid: id,
        permanent: choice,
        replacement: project(proj.mode),
      });
      db = fresh;
      state = db.state;
      indexCache = null;
      histories.delete(id);
      groupSet.clear();
      eraseSet.clear();
      openDeckId = null;
      render();
      return toast(
        !choice
          ? "项目和布局已删除，素材与任务记录已保留"
          : "已清理 " +
              report.count +
              " 个文件" +
              (report.shared
                ? "，已跳过并保留共用素材或受保护文件 " + report.shared + " 项"
                : "") +
              (report.failed ? "，另有 " + report.failed + " 项未能清理" : ""),
      );
    }
    case "close":
      return close();
    case "jobDetails": {
      const t = task(id);
      return show(
        "生成详情",
        "<p>" +
          esc(pretty(t.d.model)) +
          " · " +
          esc(summary(t.d)) +
          "</p><p>" +
          esc(t.d.estimate) +
          (t.providerName ? " · " + esc(t.providerName) : "") +
          '</p><p class="jobInfo">' +
          esc(
            [t.remote, t.saved, t.notice, ...(t.transfer || [])]
              .filter(Boolean)
              .join("\n"),
          ) +
          '</p><p class="jobInfo">' +
          esc(t.d.prompt) +
          "</p>" +
          btn("copyPrompt", "复制完整提示词", "copy", "soft", id) +
          taskLinks(t),
      );
    }
    case "more": {
      const r = el.getBoundingClientRect();
      return popup(
        btn("products", "商品档案", "package", "plain") +
          btn("history", "任务记录", "history", "plain") +
          btn("settingsPage", "备份迁移", "archive", "plain", "archive") +
          btn("copyAll", "复制项目提示词", "copy", "plain") +
          btn(
            "theme",
            state.light ? "深色模式" : "浅色模式",
            state.light ? "moon" : "sun",
            "plain",
          ) +
          "<hr>" +
          btn("about", "关于工作台", "info", "plain"),
        r.left,
        r.bottom + 6,
      );
    }
    case "theme":
      state.light = !state.light;
      await api("theme", state.light);
      nav();
      if (canvas()) transform();
      return save();
    case "purge":
      return eraseDialog([id]);
    case "legacyPurge":
      return fileInfo(id, true);
    case "destroy":
      await save();
      db = await api("purge", id);
      return library(false, "trash");
    case "fold": {
      const box = el.closest(".bubble");
      box.classList.toggle("open");
      el.textContent = box.classList.contains("open") ? "收起" : "展开全文";
      return;
    }
    case "quantity":
    case "pickOption": {
      const r = el.getBoundingClientRect();
      const t =
        a === "quantity" ? null : $('.tools select[data-field="' + id + '"]');
      const opts = t
        ? Array.from(t.options).map((o) => o.text)
        : ["1 张", "2 张", "3 张", "4 张"];
      popup(
        "<b>" +
          esc(t?.getAttribute("aria-label") || "生成数量 · 按张计费") +
          "</b>" +
          opts
            .map((v, i) => {
              const on = t ? i === t.selectedIndex : i === (D().count || 1) - 1;
              return btn(
                "setOption",
                v,
                on ? "check" : "circle",
                "option " + (on ? "active" : "plain"),
                id + "|" + i,
              );
            })
            .join(""),
        r.x,
        r.bottom + 5,
      );
      return;
    }
    case "setOption": {
      const [key, i] = id.split("|");
      if (!key) {
        D().count = Number(i) + 1;
        refreshControls();
        return save();
      }
      const t = $('.tools select[data-field="' + key + '"]');
      t.selectedIndex = Number(i);
      t.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }
    case "formats": {
      const r = el.getBoundingClientRect(),
        v = D().type === "video",
        current = (v ? D().ratio : D().shape) || "auto";
      popup(
        '<b>画面比例</b><div class="formats">' +
          [
            "auto",
            ...(v
              ? ratios
              : ["1:1", "3:4", "4:3", "9:16", "16:9", "2:3", "3:2"]),
          ]
            .map((k) => {
              const [w, h] = k === "auto" ? [1, 1] : k.split(":").map(Number),
                m = Math.max(w, h);
              return (
                '<button class="' +
                (current === k ? "active" : "") +
                '" data-act="formatSet" data-id="' +
                k +
                '">' +
                (k === "auto"
                  ? ico("scan")
                  : '<i style="width:' +
                    (22 * w) / m +
                    "px;height:" +
                    (22 * h) / m +
                    'px"></i>') +
                (k === "auto" ? (v ? "自适应" : "自动") : k) +
                "</button>"
              );
            })
            .join("") +
          "</div>",
        r.left,
        r.bottom + 6,
      );
      return;
    }
    case "formatSet":
      if (D().type === "video") {
        D().ratio = id;
        refreshControls();
        return save();
      }
    case "shape":
      D().shape = id;
      D().size = pixels(D());
      refreshControls();
      return save();
    case "about":
      return show(
        "关于工作台",
        "<p>AI Creative Studio 1.8.2</p><p>素材与草稿保存在本机，卸载默认保留用户数据。</p>" +
          btn("uninstall", "卸载工作台", "trash-2", "danger"),
      );
    case "cloud":
      return show(
        "腾讯云 COS",
        '<p class="hint">私有桶 · 仅使用 ai-studio/ 前缀。验证将上传测试色块并回读。签名有效期约一小时。启用后默认优先使用 COS，失败时自动改用已勾选的公开站点。敏感项目请选择“仅腾讯云 COS”。请在桶中设置生命周期清理文件。</p><div class="stack"><input id="bucket" placeholder="Bucket 含 APPID"><input id="region" placeholder="Region 如 ap-guangzhou"><input type="password" id="sid" placeholder="SecretId"><input type="password" id="secret" placeholder="SecretKey">' +
          btn("enable", "验证并加密保存", "check", "purple") +
          (db.cos ? btn("disable", "移除 COS 配置") : "") +
          "</div>",
      );
    case "enable":
    case "disable":
      if (
        a === "disable" &&
        !(await askStudio(
          "移除腾讯云配置？使用 COS 的项目将暂停视频参考上传，不会自动改用公开站点。",
        ))
      )
        return;
      db = await api(
        "cos",
        a === "disable"
          ? null
          : {
              bucket: $("#bucket").value.trim(),
              region: $("#region").value.trim(),
              id: $("#sid").value.trim(),
              secret: $("#secret").value.trim(),
            },
      );
      if (db.cos)
        for (const x of state.projects)
          if (
            !["public", "unselected", "private", "blocked"].includes(
              x.uploadPolicy,
            )
          )
            x.uploadPolicy = "cosFirst";
      await save();
      $(".uploadMode").outerHTML = policyButton();
      settings("uploads");
      return toast("设置已更新");
    case "copyAll":
    case "copyPrompt": {
      const text = id
        ? task(id).d.prompt
        : db.tasks
            .filter((t) => t.project === p.id && !(t.number > 1))
            .map((t) => t.d.prompt)
            .join("\n\n");
      if (!text) return toast("暂无历史提示词");
      await api("copy", text);
      return toast("已复制提示词");
    }
    case "mentions":
      return suggest();
    case "literal": {
      const info = JSON.parse($("#suggest").dataset.issue);
      const field = mountPrompt();
      field.setRangeText("@@", info.start, info.start + 1, "end");
      References.rebase(D(), field.value);
      refreshControls();
      mountPrompt().focus();
      mountPrompt().setSelectionRange(info.end + 1, info.end + 1);
      return save();
    }
    case "mention": {
      const d = D(),
        fromShot = $("#suggest").dataset.fromShot,
        t = mountPrompt(),
        problem = $("#suggest").dataset.issue
          ? JSON.parse($("#suggest").dataset.issue)
          : null,
        start = problem?.start ?? t.selectionStart,
        part = problem
          ? ""
          : t.value
              .slice(0, start)
              .match(/@[\p{Script=Han}a-zA-Z0-9_-]*$/u)?.[0] || "";
      const before = problem?.word;
      const position = start - part.length;
      const end = problem
        ? before.startsWith(refName(d, id))
          ? start + 1 + refName(d, id).length
          : problem.end
        : t.selectionEnd;
      if (!d.refs.includes(id)) {
        const base =
          asset(id)
            .name.replace(/\.[^.]+$/, "")
            .replace(/[^一-龥a-zA-Z0-9_-]/g, "")
            .slice(0, 20) || "参考";
        let name = /^(图片|视频|音频)\d+$/.test(base) ? base + "原件" : base,
          j = 1;
        while (Object.values(d.aliases || {}).includes(name)) name = base + ++j;
        if (
          canvas() &&
          (selected()?.managed ||
            P().agent ||
            resources(P()).some((r) => r.file === id))
        ) {
          const found = resources(P()).filter((r) => r.file === id);
          if (found.length !== 1) return openShelf();
          shelfBind(P(), selected(), found);
        } else addRefs([id]);
        if (!d.refs.includes(id)) return;
        d.aliases[id] = name;
      }
      const input = mountPrompt();
      const text = "@" + refName(d, id);
      input.setRangeText(text + " ", position, end, "end");
      const pos = input.selectionStart;
      References.rebase(d, input.value);
      d.bindings = d.bindings.filter((b) => b.start !== position);
      d.bindings.push({ id, start: position, text });
      refreshControls();
      const field = (fromShot && shotField(fromShot)) || mountPrompt();
      field.focus();
      field.setSelectionRange(pos, pos);
      return save();
    }
    case "alias":
      return show(
        "参考素材名称",
        '<input id="aliasName" maxlength="24" value="' +
          esc(refName(D(), id)) +
          '">' +
          btn("renameRef", "保存", "", "purple", id),
      );
    case "renameRef": {
      const d = D(),
        v = $("#aliasName").value.trim(),
        old = refName(d, id);
      if (
        !/^[一-龥a-zA-Z0-9_-]+$/.test(v) ||
        (/^(图片|视频|音频)\d+$/.test(v) && old !== v) ||
        d.refs.some((k) => k !== id && refName(d, k) === v)
      )
        return toast(
          "名称需唯一，可用中文、字母、数字、短横线和下划线。图片1 等编号为系统保留",
        );
      d.aliases ??= {};
      References.rewrite(d, References.list(d, asset), new Map([[id, v]]));
      d.aliases[id] = v;
      close();
      refreshControls();
      suggest();
      return save();
    }
    case "connect": {
      const left = id.startsWith("left|");
      id = id.split("|").at(-1);
      return show(
        "自定义连线 · 再点一次取消",
        '<div class="stack">' +
          p.nodes
            .filter((x) => x.id !== id)
            .map((x) =>
              btn(
                "edge",
                (p.edges?.some((e) => e[0] === id && e[1] === x.id)
                  ? "✓ "
                  : "") + (x.asset ? asset(x.asset).name : shotTitle(x)),
                "link",
                "",
                left ? x.id + "|" + id : id + "|" + x.id,
              ),
            )
            .join("") +
          "</div><p>上游右侧输出 → 下游左侧输入</p>",
      );
    }
    case "edge": {
      const [x, y] = id.split("|").map((k) => p.nodes.find((o) => o.id === k));
      close();
      if (flowLinks(p).some(([a, b]) => a === x.id && b === y.id)) {
        cutFlow(p, x, y);
        board();
        return save();
      }
      return joinCards(x, y);
    }
    case "nodeAdd": {
      const r = el.getBoundingClientRect();
      return addMenu(id, r.x, r.bottom);
    }
    case "localRef":
    case "libRef":
      p.sel = id || null;
      board();
      await save();
      return act(a === "localRef" ? "pick" : "choose", "", el);
    case "renameFile":
      return show(
        "重命名素材",
        '<input autofocus id="newLabel" maxlength="90" value="' +
          esc(asset(id).name) +
          '"><div class="row">' +
          gap +
          btn("backLib", "取消") +
          btn("saveLabel", "保存", "check", "purple", id) +
          "</div>",
      );
    case "trashFile":
      return show(
        "移入回收站？",
        '<p class="clip">' +
          esc(asset(id).name) +
          '</p><small>保留历史作品和分镜引用，可从回收站恢复。本机文件仍占用空间。</small><div class="row">' +
          gap +
          btn("backLib", "取消") +
          btn("trashGo", "移入回收站", "trash-2", "danger", id) +
          "</div>",
      );
    case "saveLabel":
    case "trashGo":
    case "recover":
      db = await api(
        "manage",
        a === "saveLabel"
          ? { id, name: $("#newLabel").value }
          : { id, trash: a === "trashGo" },
      );
      if (canvas()) board();
    case "backLib":
      return library(false, tab, true);
    case "settings":
      return settings();
    case "directory":
    case "resetDir":
      db = await api("directory", { kind: id, reset: a === "resetDir" });
      return settings("dirs");
    case "diagnose": {
      const report = $("#report");
      report.textContent = "逐站检测中，请稍候…";
      el.disabled = true;
      try {
        report.textContent = await api("diagnose", p.id);
      } finally {
        el.disabled = false;
      }
      return;
    }
    case "uninstall":
      await save();
      return api("uninstall");
    case "filter":
      hist = id;
      return historyView();
    case "locate": {
      const t = task(id),
        target = state.projects.find((x) => x.id === t.project);
      close();
      state.mode = target.mode;
      state.current[target.mode] = target.id;
      search = "";
      if (canvas())
        target.sel = target.nodes.find((n) => n.id === t.node)?.id || null;
      render();
      if (canvas()) {
        fit();
        if (!target.sel) toast("原分镜已移除");
      } else
        document
          .querySelector('[data-task="' + t.id + '"]')
          ?.scrollIntoView({ block: "center" });
      return save();
    }
    case "history":
      hist = "全部";
      return historyView();
    case "resume":
      await api("resume", id);
      close();
      return toast("正在处理原任务");
    case "adopt": {
      const n = selected();
      if (n.managed && id !== n.adopt) {
        need(!n.stale, "请重新核对前段");
        need(
          await askStudio(
            "审核并采用本版？",
            "请核对人物、包装、动作衔接、声音和对白。更换版本将要求下游重新确认。",
            "审核通过",
          ),
          "已取消",
        );
      }
      n.adopt = n.adopt === id ? null : id;
      invalidateAI(p, n);
      flowSync(p);
      board();
      await save();
      return toast(
        n.adopt
          ? "已采用 " + version(n, task(id))
          : "取消采用，显示最近成功版本",
      );
    }
    case "batch": {
      const shots = p.nodes
        .filter((n) => n.d)
        .sort((a, b) => a.order - b.order);
      const skip = shots
        .filter((n) => !chosen(n))
        .map((n) => esc(shotTitle(n)));
      const total = shots.length - skip.length;
      return show(
        "按镜头顺序导出",
        "<p>已采用 " +
          total +
          " 个镜头。遇到同名文件自动编号。</p>" +
          (skip.length
            ? '<p class="hint">未采用，将跳过 ' + skip.join("、") + "</p>"
            : "") +
          (total
            ? btn("batchGo", "选择导出目录", "folder", "purple") +
              wb("roughWB", "粗剪预览") +
              wb("openVideos", "在文件夹中打开") +
              wb("openExports", "外接后处理 · 打开目录")
            : ""),
      );
    }
    case "batchGo": {
      await save();
      const count = await api("batch", p.id);
      if (count) {
        close();
        toast("已导出 " + count + " 份成品");
      }
      return;
    }
    case "compare": {
      const t = task(id);
      const other = [
        ...new Set([...versions(selected()).map((v) => v.result), ...t.d.refs]),
      ].filter((k) => k && k !== t.result && asset(k)?.type !== "audio");
      if (!other.length) return toast("还没有其他版本或参考画面");
      show(
        "画面对比",
        '<div class="compare"><div><b>' +
          version(selected(), t) +
          "</b>" +
          media(t.result, true) +
          '</div><div><select id="alternative">' +
          other
            .map((k) => {
              const v = versions(selected()).find((v) => v.result === k);
              return (
                '<option value="' +
                k +
                '">' +
                (v ? version(selected(), v) : "参考") +
                " · " +
                esc(asset(k).name) +
                "</option>"
              );
            })
            .join("") +
          '</select><div id="other"></div></div></div>' +
          btn("sync", "同步从头播放", "play", "soft"),
        true,
      );
      const sel = $("#alternative");
      sel.onchange = () => {
        $("#other").innerHTML = media(sel.value, true);
        $("[data-act=sync]").hidden = !$(".compare video");
      };
      sel.onchange();
      return;
    }
    case "sync": {
      const all = Array.from(document.querySelectorAll(".compare video"));
      await Promise.all(
        all.map((v, i) => {
          v.muted = i > 0;
          v.currentTime = 0;
          return v.play();
        }),
      );
      return;
    }
    case "libtab":
      return library(choosing, id, true);
    case "pin": {
      const d = D();
      d.pins = d.pins || [];
      d.pins = d.pins.includes(id)
        ? d.pins.filter((k) => k !== id)
        : [...d.pins, id];
      refreshControls();
      await save();
      return toast(
        d.pins.includes(id) ? "已锁定，生成后继续保留此图" : "参考图已解锁",
      );
    }
    case "star": {
      const text = D().prompt.trim();
      if (!text) return toast("请先输入提示词");
      state.favorites ??= [];
      if (state.favorites.some((f) => f.text === text))
        return toast("这条提示词已收藏");
      state.favorites.unshift({ id: uid(), text });
      await save();
      return toast("已加入提示词库");
    }
    case "favorites":
      return favorites();
    case "unstar":
      if (!(await askStudio("删除此收藏？"))) return;
      state.favorites = state.favorites.filter((f) => f.id !== id);
      await save();
      return favorites();
    case "insert": {
      const f = state.favorites.find((f) => f.id === id);
      close();
      const t = mountPrompt();
      t.focus();
      t.setRangeText(f.text, t.selectionStart, t.selectionEnd, "end");
      t.dispatchEvent(new Event("input", { bubbles: true }));
      return save();
    }
    case "library":
      return library();
    case "choose":
      return openShelf();
    case "toggle": {
      basket = basket.includes(id)
        ? basket.filter((k) => k !== id)
        : [...basket, id];
      $('[data-act="apply"]').textContent =
        (choosing === "product" ? "确认关联 (" : "添加所选 (") +
        basket.length +
        ")";
      for (const tile of document.querySelectorAll(".tile")) {
        const i = basket.indexOf(tile.dataset.key);
        tile.classList.toggle("chosen", i >= 0);
        tile.querySelector("button").textContent =
          i >= 0 ? "已选 " + (i + 1) : "选择";
      }
      return;
    }
    case "apply":
      if (choosing === "product") {
        productsDraft.media = [...basket];
        return editProduct(productsDraft);
      }
      close();
      return addRefs(basket);
    case "import":
    case "pick":
    case "startEdit":
    case "photo": {
      if (a === "startEdit") {
        setType("image");
        D().imageMode = "edit";
        refreshControls();
        await save();
      }
      if (a === "photo") {
        setType("video");
        refreshControls();
      }
      const ids = await api("pick");
      db = await api("info");
      checkImport(ids);
      if (a === "import") {
        if (ids.length) libFilters = {};
        return library(
          id === "product" ? "product" : id === "choose",
          asset(ids[0])?.type || tab,
          true,
        );
      }
      return addRefs(ids);
    }
    case "remove":
      if (canvas() && selected()?.feed?.includes(id)) {
        const n = selected(),
          src = p.nodes.find((o) => o.d && flowSource(p, o)?.result === id);
        if (src) {
          cutFlow(p, src, n);
          board();
          return save();
        }
      }
      if (D().product?.main === id) delete D().product;
      if (canvas() && selected()?.managed) {
        const n = selected(),
          b = n.bindingsAI?.find((x) => recordAI(P(), x)?.file === id);
        if (b) {
          shelfBind(P(), n, [recordAI(P(), b)]);
          board();
          return save();
        }
      }
      detachRef(D(), id);
      refreshControls();
      return save();
    case "textMode":
      D().paused = D().refs.length ? D().refs : D().paused;
      D().refs = [];
      D().imageMode = "text";
      refreshControls();
      return save();
    case "editMode":
      if (!D().refs.length) D().refs = D().paused || [];
      delete D().paused;
      D().imageMode = "edit";
      refreshControls();
      return save();
    case "image":
    case "video":
      setType(a);
      refreshControls();
      mountPrompt().focus();
      return save();
    case "sendShot":
      chooseShot(id);
      return send();
    case "send":
      return send();
    case "preview":
      return previewAsset(id);
    case "export":
      if (await api("export", id)) toast("已保存到所选位置");
      return;
    case "jobLink":
    case "link": {
      let source;
      if (a === "jobLink") [source, id] = id.split("|");
      await save();
      const linkResult = await api("link", { id, project: p.id, task: source });
      if (!linkResult) return;
      const url = linkResult.url;
      if (!$("#linkInfo")) previewAsset(id);
      $("#linkInfo").innerHTML =
        `<input readonly value="${esc(url)}">${linkResult.kind === "private" ? "COS 签名直链 · 约 1 小时有效" : "临时公开链接 · " + esc(new URL(url).hostname) + " · 期限以站点为准"}`;
      $("#linkInfo input").select();
      return toast(
        document.execCommand("copy") ? "已复制直链" : "请按 Ctrl+C 复制",
      );
    }
    case "asImage":
      close();
      if (canvas() && (!D() || result(selected()) === id)) addNode();
      setType("image");
      return addRefs([id]);
    case "use":
      close();
      if (canvas() && (!D() || result(selected()) === id)) addNode();
      setType("video");
      return addRefs([id]);
    case "board":
      return show(
        "选择目标画布",
        (db.tasks.some((t) => t.result === id)
          ? '<p><label><input id="asShot" type="checkbox" checked> 保留提示词、参数、参考素材和成品，转为分镜</label></p>'
          : "") +
          '<div class="stack">' +
          state.projects
            .filter((x) => x.mode === "canvas")
            .map((x) =>
              btn("toBoard", x.name, "panels-top-left", "", x.id + "|" + id),
            )
            .join("") +
          btn("toBoard", "新建画布", "plus", "soft", "new|" + id) +
          "</div>",
      );
    case "toBoard": {
      const copyShot = $("#asShot")?.checked;
      let [target, k] = id.split("|");
      if (target === "new") {
        const j = project("canvas");
        j.uploadPolicy = p.uploadPolicy;
        j.name =
          "新画布 " +
          (state.projects.filter((x) => x.mode === "canvas").length + 1);
        state.projects.unshift(j);
        target = j.id;
      }
      state.current.canvas = target;
      id = k;
      close();
      state.mode = "canvas";
      search = "";
      render();
      if (copyShot) {
        const t = db.tasks.find((t) => t.result === id);
        for (const ref of t.d.refs)
          if (!P().nodes.some((n) => result(n) === ref)) addNode(ref);
        addNode(null, structuredClone(t.d)).origin = t.id;
      } else if (!P().nodes.some((n) => n.asset === id)) addNode(id);
      else P().sel = P().nodes.find((n) => n.asset === id).id;
      board();
      fit();
      return;
    }
    case "restore":
      [p.draft, p.backup] = [p.backup, p.draft];
      break;
    case "reuse":
      if (!canvas() && (p.draft.prompt.trim() || p.draft.refs.length))
        return show(
          "保留当前草稿",
          '<div class="stack">' +
            btn("clone", "复制为新对话", "copy", "soft", id) +
            btn("justText", "仅替换提示词", "text", "", id) +
            btn("fill", "替换当前草稿，可撤销", "undo", "", id) +
            "</div>",
        );
    case "clone":
    case "justText":
    case "fill":
      close();
      {
        const d = structuredClone(task(id).d);
        if (canvas()) {
          for (const k of d.refs)
            if (!P().nodes.some((o) => result(o) === k)) addNode(k);
          addNode(null, d);
          board();
          fit();
          return;
        }
        if (p.draft.prompt.trim() || p.draft.refs.length)
          p.backup = structuredClone(p.draft);
        if (a === "clone") {
          const j = project("chat");
          j.uploadPolicy = p.uploadPolicy;
          j.draft = d;
          j.name = d.prompt.slice(0, 22);
          state.projects.unshift(j);
          state.current.chat = j.id;
          search = "";
        } else if (a === "justText") {
          delete p.draft.product;
          p.draft.prompt = d.prompt;
          p.draft.bindings = [];
        } else p.draft = d;
        break;
      }
    case "shot":
      addNode();
      board();
      fit();
      return;
    case "from": {
      const d = draft();
      d.refs = [id];
      addNode(null, d);
      board();
      fit();
      return;
    }
    case "replace": {
      const ids = await api("pick");
      if (!ids.length) return;
      if (ids.length !== 1) return toast("请一次只选一个替换素材");
      db = await api("info");
      const old = selected().asset;
      if (
        p.nodes.some((n) => n.d?.refs.includes(old)) &&
        !(await askStudio("仅替换素材卡，已有分镜将保留原参考。继续吗？"))
      )
        return;
      selected().asset = ids[0];
      for (const node of p.nodes.filter((n) => n.d?.refs.includes(old))) {
        if (!p.nodes.some((n) => result(n) === old)) {
          let sel = p.sel;
          addNode(old);
          p.sel = sel;
        }
      }
      board();
      fit();
      return;
    }
    case "attach": {
      const shots = p.nodes.filter((n) => n.d);
      return show(
        "选择目标分镜",
        '<div class="stack">' +
          shots
            .map((n) =>
              btn(
                "attachTo",
                shotTitle(n) + " · " + (n.d.prompt || "空白").slice(0, 18),
                "link",
                "",
                n.id,
              ),
            )
            .join("") +
          btn("from", "新建分镜", "plus", "soft", id) +
          "</div>",
      );
    }
    case "attachTo": {
      const k = selected().asset;
      p.sel = id;
      close();
      return addRefs([k]);
    }
    case "drop": {
      const card = p.nodes.find((x) => x.id === id);
      if (!card) return;
      if (card.asset) {
        const k = card.asset;
        const affected = p.nodes.filter(
          (n) =>
            n.d &&
            ["refs", "videoRefs", "imageRefs", "paused"].some((field) =>
              n.d[field]?.includes(k),
            ),
        );
        return show(
          "从画布移除" + names[asset(k).type] + "？",
          '<p class="clip">' +
            esc(asset(k).name) +
            "</p><p>" +
            (affected.length
              ? "同步移除以下镜头中的参考及 @ 引用<br>" +
                affected
                  .map(
                    (n) =>
                      esc(shotTitle(n)) +
                      (n.d.pins?.includes(k) ? "（已锁定，将解除）" : ""),
                  )
                  .join("、")
              : "未被分镜引用") +
            '</p><p class="hint">关联线一并移除。保留素材库原件、历史成片及其他画布。</p><div class="row">' +
            gap +
            btn("close", "取消") +
            btn("detach", "确认移除", "trash-2", "danger", id) +
            "</div>",
        );
      }
      if (!(await askStudio("移除这张卡片？原素材和已生成的任务仍保留。")))
        return;
    }
    case "detach": {
      const k = p.nodes.find((x) => x.id === id)?.asset;
      if (k) {
        close();
        for (const { d } of p.nodes) {
          if (!d) continue;
          if (d.product?.main === k) delete d.product;
          const shot = p.nodes.find((x) => x.d === d);
          if (
            shot?.managed &&
            shot.bindingsAI?.some((b) => recordAI(p, b)?.file === k)
          ) {
            shot.bindingsAI = shot.bindingsAI
              .filter((b) => recordAI(p, b)?.file !== k)
              .map((b, i) => ({
                ...b,
                order: i + 1,
                role: References.role(d.mode, recordAI(p, b).kind, i),
              }));
            if (shot.adopt) {
              shot.adopt = null;
              invalidateAI(p, shot);
            }
          }
          detachRef(d, k);
          for (const field of ["videoRefs", "imageRefs", "paused", "pins"])
            if (d[field]) d[field] = d[field].filter((x) => x !== k);
          delete d.aliases?.[k];
        }
      }
      const source = p.nodes.find((o) => o.id === id);
      if (source)
        for (const [a, b] of flowLinks(p))
          if (a === id && p.nodes.some((x) => x.id === b))
            cutFlow(
              p,
              source,
              p.nodes.find((x) => x.id === b),
            );
      p.edges = p.edges?.filter((pair) => !pair.includes(id));
      p.nodes = p.nodes.filter((n) => n.id !== id);
      if (p.sel === id) p.sel = null;
      break;
    }
    case "fit":
      return fit();
    case "plus":
      return zoom(1.2);
    case "minus":
      return zoom(1 / 1.2);
  }
  await save();
  render();
}
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-act]");
  if (!el) return;
  if (working) {
    if (["send", "sendShot", "rerunWB"].includes(el.dataset.act))
      toast("正在处理上次操作，请勿重复提交");
    return;
  }
  if (fly.contains(el)) fly.hidePopover();
  working = true;
  try {
    await act(el.dataset.act, el.dataset.id, el);
  } catch (err) {
    toast(err.message);
  } finally {
    working = false;
  }
});
document.addEventListener("input", (e) => {
  const t = e.target,
    k = t.dataset.field;
  if (t.id === "fileSearch") {
    libFilters.query = t.value;
    return filterLibrary();
  }
  if (t.id === "productSearch") {
    for (const el of many("[data-product]")) {
      const product = productById(el.dataset.product);
      el.hidden = !Catalog.norm(Catalog.format(product)).includes(
        Catalog.norm(t.value),
      );
    }
    return;
  }
  if (t.dataset.shot) {
    chooseShot(t.dataset.shot);
    const peer = mountPrompt();
    if (!peer) return;
    peer.value = t.value;
    peer.setSelectionRange(t.selectionStart, t.selectionEnd);
    peer.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  if (t.id === "search") {
    search = t.value;
    navList();
    return;
  }
  if (!k) return;
  if (k === "tier") {
    if (imageProfile(D().model)) D().imageSize = t.value;
    else
      D().model = db.models.image.find(
        (m) => !imageProfile(m) && tier(m) === t.value,
      );
    refreshControls();
    return save();
  }
  if (k === "model") delete D().imageSize;
  if (k === "type") setType(t.value);
  else if (k === "prompt") References.rebase(D(), t.value);
  else
    D()[k] =
      k === "audio" ? t.checked : k === "seconds" ? Number(t.value) : t.value;
  if (k === "prompt") {
    grow(t);
    if ($("#reviewIssue")) $("#reviewIssue").hidden = true;
    document
      .querySelectorAll(".badRef")
      .forEach((row) => row.classList.remove("badRef"));
    const match = t.value
      .slice(0, t.selectionStart)
      .match(/(?<!@)@([\p{Script=Han}a-zA-Z0-9_-]*)$/u);
    if (
      !P().lightChat &&
      match &&
      (!match[1] ||
        !D().bindings?.some(
          (b) =>
            b.start === match.index && match[1].startsWith(b.text.slice(1)),
        ))
    )
      suggest(match[1]);
    else if ($("#suggest")) {
      $("#suggest").innerHTML = "";
      delete $("#suggest").dataset.issue;
    }
    syncShot();
    clearTimeout(draftTimer);
    draftTimer = setTimeout(save, 180);
  } else {
    refreshControls();
    save();
  }
});
document.addEventListener("keydown", (e) => {
  if (
    e.key === "Escape" &&
    !modal.open &&
    !working &&
    $("#suggest")?.childElementCount
  ) {
    $("#suggest").innerHTML = "";
    delete $("#suggest").dataset.issue;
  }
  if (e.key !== "Enter" || e.isComposing || e.shiftKey) return;
  if (e.target.matches(".line")) e.target.click();
  if (e.target.id === "name") $('[data-act="renameOk"]').click();
  if (
    e.target.tagName === "TEXTAREA" &&
    !working &&
    !modal.open &&
    (e.ctrlKey || e.metaKey)
  ) {
    e.preventDefault();
    $(".tools .purple")?.click();
  }
});
window.addEventListener("beforeunload", () => {
  if (state && !archiveBusy) {
    if (drag) pointerEnd({ type: "pointercancel" });
    save();
  }
});
async function init() {
  db = await api("init");
  state = db.state;
  if (!state) {
    const a = project("chat"),
      b = project("canvas");
    state = {
      mode: "chat",
      current: { chat: a.id, canvas: b.id },
      projects: [a, b],
    };
    await save();
  }
  for (const p of state.projects)
    for (const d of [p.draft, p.backup, ...p.nodes.map((n) => n.d)]) {
      if (d?.type === "image" && d.imageMode !== "edit" && d.refs?.length) {
        d.videoRefs = d.refs;
        d.refs = [];
      }
    }
  for (const p of state.projects) {
    if (
      db.cos &&
      !["public", "unselected", "private", "blocked"].includes(p.uploadPolicy)
    )
      p.uploadPolicy = "cosFirst";
    p.uploadPolicy ??= "unselected";
    flowSync(p);
  }
  if (!state.cinemaTheme) {
    state.light = false;
    state.cinemaTheme = true;
  }
  state.reviewVersion = "1.8.2";
  await save();
  render();
  let pendingRefresh;
  studio.listen(async function refresh() {
    clearTimeout(pendingRefresh);
    if (drag || viewFrame) {
      pendingRefresh = setTimeout(refresh, 320);
      return;
    }
    const fresh = await api("info");
    if (drag || viewFrame) {
      pendingRefresh = setTimeout(refresh, 320);
      return;
    }
    db = fresh;
    generationControls();
    refreshQueue();
    if (modal.open && $("#historyBody")) historyView();
    for (const project of state.projects)
      if (project.mode === "canvas") flowSync(project);
    await save();
    if (canvas()) {
      const fromCard = document.activeElement?.dataset?.shot;
      const t = fromCard ? shotField(fromCard) : mountPrompt(),
        focus = t && document.activeElement === t,
        s = t?.selectionStart,
        end = t?.selectionEnd,
        scroll = $(".inspector").scrollTop,
        restore = keepPlayers($(".inspector")),
        restoreWorld = keepPlayers($(".world"));
      board();
      restoreWorld();
      restore();
      $(".inspector").scrollTop = scroll;
      const restored = fromCard ? shotField(fromCard) : mountPrompt();
      if (focus && restored) {
        restored.focus({ preventScroll: true });
        restored.setSelectionRange(s, end);
      }
    } else {
      const f = $("#feed");
      renderFeed(f.scrollHeight - f.scrollTop - f.clientHeight < 110);
    }
  });
}
function imageProfile(model) {
  return db?.services?.find((x) => x.id === db.active.image)?.keys.image
    ?.profiles?.[model];
}
function tier(model) {
  const pr = imageProfile(model);
  if (pr) return pr.sizes.join("/") || "默认";
  return model === "gpt-image-2.6" || !model.startsWith("gpt-image-2.6-")
    ? "1K"
    : model.endsWith("-g")
      ? "原生 4K"
      : "超分 4K";
}
function estimate(d) {
  if (!d.model) return "";
  if (
    serviceById(db.active[d.type])?.base !== db.base ||
    !/^seedance-2\.6(-flash)?$|^gpt-image-2\.6(-(?:c|(?:sunburst|flare)-[cg]))?$/.test(
      d.model,
    )
  )
    return "以站点账单为准";
  if (d.type === "image")
    return (
      "预计 ¥" +
      (
        { "1K": 0.04, "超分 4K": 0.1, "原生 4K": 0.5 }[tier(d.model)] *
        (d.count || 1)
      ).toFixed(2)
    );
  const ref = d.refs.some((k) => asset(k)?.type === "video");
  const rates = d.model.endsWith("flash")
    ? { "480p": [0.095, 0.15], "720p": [0.16, 0.28], "1080p": [0.391, 0.729] }
    : { "720p": [0.378, 0.64], "1080p": [1.275, 2.51], "4k": [1.99, 3.94] };
  const rate = rates[d.resolution]?.[Number(ref)];
  return rate
    ? (d.seconds < 0 ? "预扣约 ¥" : "预计 ¥") +
        (rate * (d.seconds < 0 ? 30 : d.seconds))
          .toFixed(3)
          .replace(/(\.\d\d)0$/, "$1")
    : "以账单为准";
}
function pixels(d) {
  if (!d.shape || d.shape === "auto") return "";
  const [x, y] = d.shape.split(":").map(Number);
  const pr = imageProfile(d.model);
  if (pr && !pr.sizes.length) return "";
  const n = pr
    ? parseInt(d.imageSize || pr.sizes[0]) * 1024
    : tier(d.model) === "1K"
      ? 1024
      : 4096;
  return [x, y]
    .map((v) => 16 * Math.round((n * v) / Math.max(x, y) / 16))
    .join("x");
}
function shapeControls(d) {
  const pr = imageProfile(d.model);
  if (pr) {
    const sizes = pr.sizes;
    if (!sizes.includes(d.imageSize)) d.imageSize = sizes[0];
    return (
      (sizes.length
        ? '<select data-field="tier" aria-label="图片清晰度">' +
          sizes
            .map(
              (t) =>
                "<option " +
                (t === d.imageSize ? "selected" : "") +
                ">" +
                t +
                "</option>",
            )
            .join("") +
          "</select>"
        : "") + formatButton(d)
    );
  }
  const tiers = [
    ...new Set(db.models.image.filter((x) => !imageProfile(x)).map(tier)),
  ];
  const shape = d.shape || "auto";
  return (
    (tiers.length
      ? '<select data-field="tier" aria-label="图片清晰度">' +
        tiers
          .map(
            (t) =>
              "<option " +
              (tier(d.model) === t ? "selected" : "") +
              ">" +
              t +
              "</option>",
          )
          .join("") +
        "</select>"
      : "") + formatButton(d)
  );
}
function formatButton(d) {
  const value = (d.type === "video" ? d.ratio : d.shape) || "auto";
  return btn(
    "formats",
    value === "auto" ? (d.type === "video" ? "自适应" : "自动画幅") : value,
    "proportions",
    "formatBtn",
    "",
    d.size || "选择画幅",
  );
}
const fly = document.createElement("div");
fly.popover = "auto";
fly.id = "fly";
document.body.append(fly);
function popup(html, x, y) {
  fly.innerHTML = html;
  icons();
  fly.showPopover();
  fly.style.left =
    Math.max(8, Math.min(x, innerWidth - fly.offsetWidth - 10)) + "px";
  fly.style.top =
    Math.max(
      8,
      y + fly.offsetHeight > innerHeight - 10 ? y - fly.offsetHeight - 42 : y,
    ) + "px";
}
function addMenu(id, x, y) {
  popup(
    (id
      ? btn("sendShot", "重新生成", "refresh-cw", "plain", id) + "<hr>"
      : "") +
      "<b>添加参考素材</b>" +
      btn("localRef", "本地导入", "upload", "plain", id) +
      btn("libRef", "从素材库选择", "folder-open", "plain", id) +
      (id ? "" : "<hr>" + btn("shot", "新建分镜", "plus", "plain")),
    x,
    y,
  );
}
document.addEventListener("contextmenu", (e) => {
  if (!e.target.closest(".plane") || e.target.closest("textarea") || working)
    return;
  e.preventDefault();
  const id = e.target.closest("[data-node]")?.dataset.node;
  addMenu(
    P().nodes.find((n) => n.id === id)?.d ? id : "",
    e.clientX,
    e.clientY,
  );
});
let hist = "全部";
function historyView() {
  const items = db.tasks.filter(
    (t) =>
      hist === "全部" ||
      (hist === "本项目"
        ? t.project === P().id
        : hist === "进行中"
          ? [
              "准备素材",
              "准备提交",
              "正在提交",
              "排队中",
              "生成中",
              "下载中",
            ].includes(t.status)
          : ["待核对", "待查询", "下载中断", "生成失败", "准备失败"].includes(
              t.status,
            )),
  );
  const html =
    '<div class="row">' +
    ["全部", "本项目", "进行中", "需处理"]
      .map((h) => btn("filter", h, "", hist === h ? "active" : "plain", h))
      .join("") +
    "</div>" +
    (items
      .slice()
      .reverse()
      .map(
        (t) =>
          '<div class="row"><b>' +
          esc(pretty(t.d.model)) +
          '</b><span class="clip">' +
          esc(t.d.prompt) +
          "</span>" +
          (t.result ? btn("preview", "查看", "expand", "mini", t.result) : "") +
          (state.projects.some((p) => p.id === t.project)
            ? btn("locate", "定位", "", "mini", t.id)
            : "") +
          btn("reuse", "编辑", "", "mini", t.id) +
          "</div>" +
          status(t) +
          "<hr>",
      )
      .join("") || "没有符合条件的任务");
  if (modal.open && $("#historyBody")) {
    const y = modal.scrollTop;
    $("#historyBody").innerHTML = html;
    icons();
    modal.scrollTop = y;
  } else show("任务记录", '<div id="historyBody">' + html + "</div>", true);
}
document.addEventListener("change", async (e) => {
  if (!e.target.matches("[data-provider]")) return;
  const group = Array.from(document.querySelectorAll("[data-provider]"));
  group.forEach((x) => (x.disabled = true));
  try {
    db = await api(
      "providers",
      group.filter((x) => x.checked).map((x) => x.dataset.provider),
    );
    $("#report").textContent = "站点设置已保存";
  } catch (err) {
    e.target.checked = !e.target.checked;
    toast(err.message);
  } finally {
    group.forEach((x) => (x.disabled = false));
  }
});
async function importMedia(e) {
  const files = Array.from((e.clipboardData || e.dataTransfer)?.files || []);
  if (!files.length) return;
  e.preventDefault();
  const inShelf = !!$(".shelf"),
    inLibrary = !!$(".libbar") || inShelf;
  if ((modal.open && !inLibrary) || working) return;

  const p = P(),
    n = selected(),
    ids = [];
  working = true;
  try {
    for (const f of files) {
      if (f.size > 100000000)
        throw Error("单份素材不能超过 100 MB，视频请通过本地导入选择压缩");
      ids.push(
        ...(await api("ingest", [
          { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) },
        ])),
      );
    }
    db = await api("info");
    checkImport(ids);
    if (inShelf) return stageFiles(ids);
    if (inLibrary) {
      if ($(".libbar")) library(choosing, asset(ids[0])?.type, true);
      return;
    }
    if (p === P() && selected() === n) addRefs(ids);
    else toast("已导入素材库");
  } catch (err) {
    toast(err.message);
  } finally {
    working = false;
  }
}
document.addEventListener("dragstart", (e) => {
  const el = e.target.closest?.(".thumb[draggable=true]");
  if (el) e.dataTransfer.setData("application/x-aistudio", el.dataset.id);
});
document.addEventListener("dragover", (e) => {
  if (e.dataTransfer.types.includes("application/x-aistudio")) e.preventDefault();
});
document.addEventListener("drop", (e) => {
  const id = e.dataTransfer.getData("application/x-aistudio");
  const target = e.target.closest?.(".thumb[draggable=true]");
  if (!id || !target || working) return;
  e.preventDefault();
  const a = D().refs,
    i = a.indexOf(id),
    j = a.indexOf(target.dataset.id);
  if (i >= 0 && j >= 0) {
    a.splice(j, 0, ...a.splice(i, 1));
    refreshControls();
    save();
  }
});
document.addEventListener("dragover", (e) => {
  if (e.dataTransfer.types.includes("Files")) e.preventDefault();
});
document.addEventListener("drop", importMedia);
document.addEventListener("paste", importMedia);

window.addEventListener("DOMContentLoaded", () =>
  init().catch((e) => toast(e.message)),
);
