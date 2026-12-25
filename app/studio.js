/* UI extensions share the existing, isolated renderer state. */
const many = (q, root = document) => Array.from(root.querySelectorAll(q));
const drawIcons = (root) => lucide.createIcons({ root });
const formatSize = (n) =>
  n >= 1073741824
    ? (n / 1073741824).toFixed(2) + " GB"
    : n >= 1048576
      ? (n / 1048576).toFixed(1) + " MB"
      : n >= 1024
        ? Math.ceil(n / 1024) + " KB"
        : (n || 0) + " B";
const mountPrompt = () => $('textarea[data-field="prompt"]');
function shotField(id) {
  return $('[data-shot="' + id + '"]');
}
function canvasTools() {
  return (
    '<div class="canvasActions">' +
    btn("ai", "AI 连接", "plug", "plain") +
    btn("pick", "本地导入", "image-plus", "plain") +
    btn("choose", "素材库", "folder-open", "plain") +
    btn("shot", "新增分镜", "plus", "purple") +
    btn("batch", "导出采用版", "download", "plain") +
    "</div>"
  );
}
function mediaWidth(n) {
  const normal = n.asset ? 240 : 306;
  return Number.isFinite(n.mediaWidth)
    ? Math.max(n.asset ? 70 : 184, Math.min(1200, n.mediaWidth))
    : normal;
}
function cardWidth(n) {
  return n.asset ? mediaWidth(n) : n.note ? 292 : Math.max(454, mediaWidth(n));
}
function addNode(k, d, anchor) {
  const p = P(),
    n = { id: uid(), x: k ? 0 : 360, y: 0 };
  if (k) {
    n.asset = k;
    if (anchor) {
      n.x = anchor.x - cardWidth(n) - 140;
      n.y = anchor.y;
    }
  } else {
    n.order = ++p.serial;
    n.d = d || draft();
  }
  const heights = canvasMetrics();
  for (const old of [...p.nodes].sort((a, b) => a.y - b.y)) {
    const box = heights.get(old.id),
      h = box?.h || estimateHeight(old);
    if (
      old.x + cardWidth(old) + 26 > n.x &&
      old.x < n.x + cardWidth(n) + 26 &&
      old.y + h + 32 > n.y &&
      old.y < n.y + estimateHeight(n) + 32
    )
      n.y = old.y + h + 38;
  }
  p.nodes.push(n);
  p.sel = n.id;
  return n;
}
function estimateHeight(n) {
  const f = asset(result(n));
  return (
    (n.asset ? 92 : !deckOpen(n) ? 96 : 245) +
    (f?.width
      ? (cardWidth(n) * f.height) / f.width
      : f?.type === "video"
        ? cardWidth(n) * 1.78
        : 158)
  );
}
function canvasMetrics() {
  const map = new Map();
  for (const box of many(".world .node"))
    map.set(box.dataset.node, { w: box.offsetWidth, h: box.offsetHeight });
  return map;
}
function fit(remember = true) {
  const p = P(),
    plane = $(".plane");
  if (!plane) return;
  if (!p.nodes.length) Object.assign(p, { x: 35, y: 45, z: 1 });
  else {
    const boxes = canvasMetrics();
    const l = Math.min(...p.nodes.map((n) => n.x)),
      t = Math.min(...p.nodes.map((n) => n.y));
    const w =
      Math.max(
        ...p.nodes.map((n) => n.x + (boxes.get(n.id)?.w || cardWidth(n))),
      ) - l;
    const h =
      Math.max(
        ...p.nodes.map((n) => n.y + (boxes.get(n.id)?.h || estimateHeight(n))),
      ) - t;
    p.z = Math.max(
      0.03,
      Math.min(
        1.1,
        (plane.clientWidth - 72) / w,
        (plane.clientHeight - 109) / h,
      ),
    );
    p.x = (plane.clientWidth - w * p.z) / 2 - l * p.z;
    p.y = (plane.clientHeight - 61 - h * p.z) / 2 - t * p.z;
  }
  transform();
  if (remember) save();
}
function tidy() {
  const p = P();
  p.preLayout = p.nodes.map((n) => [n.id, n.x, n.y]);
  layoutAI(p);
  board();
  fit();
}
function wires() {
  const svg = $(".wires");
  if (!svg) return;
  const p = P(),
    nodes = p.nodes,
    lines = [],
    seen = new Set();
  const visuals = new Map(
    many(".world .node").map((node) => [
      node.dataset.node,
      node.querySelector(".shotVisual"),
    ]),
  );
  function line(from, to, manual) {
    if (!from || !to || from === to || seen.has(from.id + to.id)) return;
    seen.add(from.id + to.id);
    const visual = (n) => {
      const el = visuals.get(n.id);
      return el
        ? {
            w: el.offsetWidth,
            h: el.offsetHeight,
            x: n.x + el.offsetLeft,
            y: n.y + el.offsetTop,
          }
        : null;
    };
    const a = visual(from),
      b = visual(to);
    if (!a || !b) return;
    const side = (box, dir) => {
      const port = box.querySelector(dir > 0 ? ".right" : ".left");
      return [
        box.offsetLeft + port.offsetLeft + port.offsetWidth / 2,
        box.offsetTop + port.offsetTop,
      ];
    };
    const [x1, y1] = side(visuals.get(from.id), 1),
      [x2, y2] = side(visuals.get(to.id), -1);
    const x = from.x + x1,
      y = from.y + y1,
      r = to.x + x2,
      s = to.y + y2;
    const delta = Math.max(58, Math.abs(r - x) * 0.4),
      mid = [x + delta, y, r - delta, s],
      center = (x + r) / 2;
    lines.push(
      `<g data-edge="${from.id}|${to.id}" class="${manual ? "manual" : "reference"} ${[from.id, to.id].includes(p.sel) ? "lit" : ""}"><path class="wireHit" d="M${x},${y} C${mid.join(" ")} ${r},${s}" fill="none"/><path class="wireInk" d="M${x},${y} C${mid.join(" ")} ${r},${s}" fill="none"/><circle cx="${x}" cy="${y}" r="4"/><circle cx="${r}" cy="${s}" r="4"/><g class="snip" transform="translate(${center},${(y + s) / 2})"><title>${manual ? "删除自定义连线" : "断开参考引用"}</title><circle r="11"/><path d="M-3 -3L3 3M3 -3L-3 3"/></g></g>`,
    );
  }
  for (const n of nodes) {
    const keys = foldedImages(n);
    if (keys.length) {
      const el = visuals.get(n.id),
        port = el?.querySelector(".left");
      if (port) {
        const x = n.x + el.offsetLeft + port.offsetLeft + port.offsetWidth / 2,
          y = n.y + el.offsetTop + port.offsetTop;
        lines.push(
          '<path class="wireInk" fill="none" d="M' +
            (n.x - 44) +
            " " +
            (n.y + 108) +
            " C" +
            n.x +
            " " +
            (n.y + 108) +
            " " +
            (x - 44) +
            " " +
            y +
            " " +
            x +
            " " +
            y +
            '"/>',
        );
      }
    }
    for (const k of n.d?.refs || []) {
      if (keys.includes(k) || n.feed?.includes(k)) continue;
      line(
        nearby(nodes, n, k) ||
          nodes.find((o) => o !== n && o.d && result(o) === k),
        n,
        false,
      );
    }
    if (n.dep) line(findShot(p, n.dep.shot_id), n, true);
  }
  for (const [a, b] of p.edges || [])
    line(
      nodes.find((n) => n.id === a),
      nodes.find((n) => n.id === b),
      true,
    );
  svg.innerHTML = lines.join("");
}
function canvasMedia(f) {
  if (!f) return "";
  if (f.type === "audio")
    return (
      '<div class="soundPlate">' +
      ico("audio-lines") +
      "<span>音频参考</span></div>"
    );
  const src = local(f.id);
  return f.type === "image"
    ? `<img alt="${esc(f.name)}" draggable="false" src="${src}">`
    : `<video muted playsinline preload="metadata" src="${src}#t=0.05"></video>`;
}
let openDeckId = null;
function shotTitle(n) {
  return (
    n.title || (n.note ? "文本 " : "镜头 ") + String(n.order).padStart(2, "0")
  );
}
function deckOpen(n) {
  return n.id === openDeckId && n.id === P().sel;
}
function showDeck(id) {
  openDeckId = id;
  for (const card of many(".deckNode")) {
    const open =
      !!id && card.dataset.node === id && card.classList.contains("selected");
    card.classList.toggle("deckClosed", !open);
    const button = card.querySelector('[data-act="foldDeck"]');
    button.setAttribute("aria-expanded", String(open));
    button.title = open ? "隐藏编辑器" : "展开编辑器";
  }
}
// Reveal the editor above the dock without rescaling the user's canvas.
function revealDeck() {
  const card = $(".deckNode.selected:not(.deckClosed) .shotDeck");
  if (!card) return;
  const bounds = card.getBoundingClientRect(),
    area = $(".plane").getBoundingClientRect();
  const dx = Math.max(
    area.left + 10 - bounds.left,
    Math.min(0, area.right - 10 - bounds.right),
  );
  const dy = Math.max(
    area.top + 10 - bounds.top,
    Math.min(0, $(".dock").getBoundingClientRect().top - 12 - bounds.bottom),
  );
  if (dx || dy) {
    P().x += dx;
    P().y += dy;
    transform();
  }
}
function renameShot(n) {
  if (!n?.d || n.note || modal.open || working) return;
  const tag = shotField(n.id)?.closest(".node")?.querySelector(".shotName");
  if (!tag || tag.hidden) return;
  const input = document.createElement("input");
  input.className = "shotRename";
  input.setAttribute("aria-label", "分镜名称");
  input.maxLength = 48;
  input.value = shotTitle(n);
  tag.hidden = true;
  tag.after(input);
  let cancelled = false;
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.isComposing || !["Enter", "Escape"].includes(e.key)) return;
    e.preventDefault();
    cancelled = e.key === "Escape";
    finish();
    tag.focus({ preventScroll: true });
  };
  const finish = () => {
    input.onblur = null;
    const name = input.value.trim();
    input.remove();
    tag.hidden = false;
    if (cancelled || !name || name === shotTitle(n)) return;
    n.title = name;
    tag.querySelector(".clip").textContent = name;
    tag.title = name + " · 双击改名";
    shotField(n.id)?.setAttribute("aria-label", name + "提示词");
    const h = $(".inspectHead h3");
    if (h && selected() === n) h.textContent = name;
    save().catch((e) => toast(e.message));
  };
  input.onblur = finish;
  input.focus({ preventScroll: true });
  input.select();
}
document.addEventListener("dblclick", (e) => {
  if (e.target.closest(".shotName")) renameShot(selected());
});
document.addEventListener("keydown", (e) => {
  if (
    e.key === "F2" &&
    !e.isComposing &&
    canvas() &&
    !e.target.closest("textarea,input,select,dialog,[contenteditable]")
  ) {
    e.preventDefault();
    renameShot(selected());
  }
});
function drawCard(n) {
  const k = result(n),
    f = asset(k),
    view = visible(n),
    last = list(n).at(-1),
    isAsset = !!n.asset;
  const label = isAsset ? "参考" + (names[f?.type] || "素材") : shotTitle(n);
  const visual = f,
    medium = (isAsset ? f?.type : n.d?.type) === "image" ? "image" : "video";
  const art =
    flowBusy(last) && !isAsset
      ? flowStatus(last)
      : visual
        ? canvasMedia(visual).replace("<video muted", "<video controls muted")
        : ico(isAsset ? "file-question" : medium);
  const ratio = n.d && (n.d.type === "video" ? n.d.ratio : n.d.shape);
  const dimensions = /^\d+:\d+$/.test(ratio)
    ? ratio.replace(":", "/")
    : visual?.width
      ? visual.width + "/" + visual.height
      : "";
  const running = last && last !== view && last.status !== "已完成";
  const info = isAsset
    ? formatSize(f?.bytes)
    : running
      ? last.status
      : (view ? version(n, view) + " · " : "") + summary(n.d);
  return `<div class="node ${n.d && !n.note ? "deckNode" : ""} ${deckOpen(n) ? "" : "deckClosed"} ${n.note ? "textNote" : ""} ${isAsset ? "assetNode" : "shotNode"} ${P().sel === n.id ? "selected" : ""}" data-node="${n.id}" style="left:${n.x}px;top:${n.y}px;width:${cardWidth(n)}px;--mediaWidth:${mediaWidth(n)}px">
 <div class="shotVisual"><button class="jack left" title="添加上游参考 · 输入">+</button><button class="jack right" title="延续到下一镜头 · 输出">+</button><div class="row nodeTop">${!isAsset && !n.note ? `<button type="button" class="tag shotName" data-act="selectShot" data-id="${n.id}" title="${esc(label)} · 双击改名">${ico(medium)}<span class="clip">${esc(label)}</span></button>` : `<span class="tag">${ico(isAsset ? (f?.type === "image" ? "image" : f?.type === "video" ? "film" : "music") : n.note ? "type" : medium)}${esc(label)}</span>`}${running ? `<small class="clip">${esc(last.status)}</small>` : view ? `<small>${esc(version(n, view))}</small>` : ""}${gap}
 ${refImages(n).length >= 6 ? sq("bundle", "layers", n.id, n.foldRefs ? "展开参考图" : "折叠参考图") : ""}${visual ? sq("preview", "expand", visual.id, "放大预览") : ""}${n.d && !n.note ? sq("foldDeck", "chevron-down", n.id, deckOpen(n) ? "隐藏编辑器" : "展开编辑器") : ""}${isAsset ? "" : sq("nodeAdd", "plus", n.id, "添加参考素材")}${sq("drop", "trash-2", n.id, "从画布移除")}</div>
 <div class="picture ${visual ? "fullBleed" : "newShot"}" style="${dimensions ? "aspect-ratio:" + dimensions : ""}">${art}</div>${n.note ? "" : ["nw", "ne", "sw", "se"].map((c) => `<button class="corner ${c}" data-corner="${c}" tabindex="-1" aria-label="拖动缩放" title="拖动缩放 · 双击恢复默认大小"></button>`).join("")}</div>
 ${!isAsset && !n.note ? shotDeck(n, label, info) : ""}
 <div class="nodeBottom"><div class="row nodeCaption"><span class="clip" title="${esc(isAsset ? f?.name : info)}">${esc(isAsset ? f?.name : info)}</span>${gap}${isAsset ? "<small>" + info + "</small>" : sq("editShot", "pencil-line", n.id, "编辑提示词")}</div>
 ${!n.note ? "" : `<textarea rows="3" spellcheck="false" data-shot="${n.id}" aria-label="${esc(label)}提示词" placeholder="输入分镜提示词，@ 引用素材…">${esc(n.d.prompt)}</textarea>`}</div></div>`;
}
function syncShot() {
  const n = selected();
  if (!canvas() || !n?.d) return;
  const box = shotField(n.id);
  if (box && box.value !== n.d.prompt) box.value = n.d.prompt;
  const title = $(".node.selected .nodeCaption .clip"),
    view = visible(n),
    last = list(n).at(-1);
  const duration = $(".node.selected [data-act=deckTime]"),
    cost = $(".node.selected .deckCost");
  if (duration)
    duration.lastChild.textContent =
      n.d.seconds === -1 ? "自动" : n.d.seconds + "s";
  if (cost) cost.textContent = estimate(n.d).replace("预计 ", "");
  if (title) {
    title.title = title.textContent =
      last && last !== view && last.status !== "已完成"
        ? last.status
        : (view ? version(n, view) + " · " : "") + summary(n.d);
  }
}
function chooseShot(id) {
  if (P().sel !== id) {
    $(".node #suggest")?.remove();
    P().sel = id;
    for (const el of many(".world .node"))
      el.classList.toggle("selected", el.dataset.node === id);
    showDeck(null);
    inspect();
    wires();
    save();
  }
}
let resizeCards;
function board() {
  const p = P(),
    world = $(".world");
  if (!world) return;
  resizeCards?.disconnect();
  flowSync(p);
  world.innerHTML = '<svg class="wires"></svg>' + flowDisplay(p);
  if (p.sel !== openDeckId) openDeckId = null;
  showDeck(openDeckId);
  const plane = $(".plane");
  plane.querySelector(".boardIntro")?.remove();
  if (!p.nodes.length)
    plane.insertAdjacentHTML(
      "beforeend",
      `<div class="boardIntro">${art}<h2>从第一张参考图开始</h2><p>拖入图片或视频，也可以先写分镜提示词</p><div class="row">${btn("choose", "从素材库选择", "folder-open") + btn("shot", "新建分镜", "plus", "purple")}</div></div>`,
    );
  $(".dock").innerHTML =
    ico("hand") +
    sq("minus", "minus", "", "缩小") +
    '<span id="scale"></span>' +
    sq("plus", "plus", "", "放大") +
    "<i></i>" +
    btn("fit", "适应画布", "maximize", "plain") +
    btn("tidy", "整理", "layout-grid", "plain") +
    (p.preLayout ? sq("undoTidy", "undo-2", "", "撤销整理") : "");
  transform();
  wires();
  inspect();
  foldPanel();
  requestAnimationFrame(paintFlow);
  resizeCards = new ResizeObserver(() => {
    if (canvas() && world.isConnected) wires();
  });
  for (const el of many(".node", world)) resizeCards.observe(el);
  for (const el of many(".fullBleed video", world))
    el.onloadedmetadata = () => {
      if (
        el.videoWidth &&
        el.isConnected &&
        !el.parentElement.style.aspectRatio
      ) {
        el.parentElement.style.aspectRatio =
          el.videoWidth + "/" + el.videoHeight;
        wires();
      }
    };
}

let settingsPage = "model",
  serviceId,
  archiveBusy = false;
const serviceById = (id) => db.services.find((x) => x.id === id);
function settings(page = "model", id = serviceId) {
  settingsPage = page;
  const site =
    serviceById(id) ||
    serviceById(db.active.video) ||
    serviceById(db.active.image) ||
    db.services[0];
  serviceId = site?.id;
  const tabRow = [
    ["model", "模型站点", "server"],
    ["uploads", "素材上传", "cloud"],
    ["dirs", "成品保存", "folder-down"],
    ["archive", "备份迁移", "hard-drive"],
  ]
    .map(([k, label, icon]) =>
      btn("settingsPage", label, icon, k === page ? "active" : "plain", k),
    )
    .join("");
  const title = `<div class="settingsNav">${tabRow}</div>`;
  const section = (icon, name, info) =>
    `<div class="sectionTitle">${ico(icon)}<div><b>${name}</b><small>${info}</small></div></div>`;
  let html;
  if (page === "model") {
    const list = db.services
      .map(
        (s) =>
          `<button class="serviceTab ${s === site ? "current" : ""}" data-act="serviceSelect" data-id="${s.id}"><b class="clip">${esc(s.name)}</b><small class="clip">${esc(new URL(s.base).host)}</small><span>${
            ["video", "image"]
              .filter((k) => s.keys[k] && s.id === db.active[k])
              .map((k) => "<em>" + names[k] + "</em>")
              .join("") ||
            "<small>" +
              (Object.keys(s.keys).length ? "备用" : "待配置") +
              "</small>"
          }</span></button>`,
      )
      .join("");
    const fields = site
      ? ["video", "image"].map((k) => credentialRow(site, k)).join("")
      : "";
    html = `<div class="serviceLayout"><aside class="serviceList"><div class="row"><b>服务站点</b><small>${db.services.length}</small></div>${list}${btn("newSite", "新增站点", "plus", "soft")}</aside><div class="serviceBody">${site ? `<div class="row siteName">${ico("globe")}<b class="clip">${esc(site.name)}</b>${gap}${sq("editSite", "pencil", site.id, "编辑站点")}${sq("removeSite", "trash-2", site.id, "删除站点")}</div><code class="endpoint">${esc(site.base)}</code>${fields}<small class="settingsHint">${ico("lock-keyhole")}密钥由当前 Windows 账户加密保存。验证不生成作品。</small>` : section("server", "还没有站点", "点击左侧新增站点，分别配置图片和视频服务。")}<div id="verifyResult" role="status"></div></div></div>`;
  } else if (page === "uploads") {
    html = `<div class="prefsBody">${section("cloud", "腾讯云 COS", db.cos ? "已启用 · 默认优先上传到私有存储" : "未配置 · 可连接私有存储桶")}${btn("cloud", db.cos ? "管理腾讯云 COS" : "接入腾讯云 COS", "settings-2", "soft")}<hr>${section("route", "备用直链站点", "仅在项目允许时使用。按勾选顺序依次尝试，校验成功即停止。")}
 <div class="sites">${db.providers.map((x, i) => `<label><input type="checkbox" data-provider="${esc(x.name)}" ${x.enabled ? "checked" : ""}><span>${i + 1}</span>${esc(x.label)}</label>`).join("")}</div><p class="hint">临时直链持有者可读取素材。全部取消勾选可停用公开站点。每个项目可单独设为「仅腾讯云 COS」。</p>${btn("diagnose", "网络诊断", "activity", "soft")}<pre id="report" role="status"></pre></div>`;
  } else if (page === "dirs") {
    html = `<div class="prefsBody">${section("folder-down", "成品目录", "素材库始终保留原件。更改目录只影响此后生成的作品。")}${["image", "video"].map((k) => `<section class="credential"><b>${names[k]}自动另存</b><p class="endpoint">${esc(db.dirs[k] || "仅保存在工作台素材库")}</p><div class="row">${btn("directory", "选择文件夹", "folder-open", "soft", k) + btn("resetDir", "仅素材库", "rotate-ccw", "plain", k)}</div></section>`).join("")}</div>`;
  } else {
    const index = Catalog.index(state, db);
    html = `<div class="prefsBody">${section("hard-drive", "本机工作区", state.projects.length + " 个项目 · " + db.assets.length + " 份素材 · 原件占用 " + formatSize(index.physical))}
 <div class="archiveGrid"><section>${ico("folder-output")}<b>创建备份</b><p>包含项目、草稿、商品档案、模板、收藏、历史版本和素材原件。相同内容只复制一次。</p>${btn("archive", "选择备份位置", "download", "purple", "backup")}</section><section>${ico("folder-input")}<b>从备份恢复</b><p>选择含 manifest.json 的文件夹。校验原件后合并项目，保留本机数据并跳过密钥配置。</p>${btn("archive", "选择备份文件夹", "folder-open", "soft", "restore")}</section></div>
 <p class="hint">只恢复可信备份。备份包含回收站素材与提示词，请妥善保管。迁移后需在新电脑重新配置个人密钥。</p>
 <div id="backupMessage" role="status"></div></div>`;
  }
  show("API 设置", title + html, true);
  modal.classList.add("prefs");
}
function editSite(site) {
  const locked = site && Object.keys(site.keys).length;
  show(
    site ? "编辑站点" : "新增站点",
    `<div class="formStack">
 <label>站点名称<input id="siteLabel" maxlength="32" placeholder="例如，电商创作组" value="${esc(site?.name)}"></label>
 <label>HTTPS 接口根地址<input id="siteBase" spellcheck="false" placeholder="https://example.com/v1" value="${esc(site?.base)}" ${locked ? "readonly" : ""}></label>
 <small>${locked ? "本站已保存密钥。若需更换地址，请新建站点或先移除密钥。" : "仅填写受信任的接口地址。需要兼容 /models 和当前图片或视频协议。仅填写域名时会补上 /v1。同一地址可为不同账户分别新建站点。"}</small>
 <div class="row">${btn("settings", "取消", "", "plain") + gap + btn("saveSite", site ? "保存修改" : "创建并配置", "check", "purple", site?.id)}</div></div>`,
  );
}
async function updateService(args, el) {
  const site = serviceId;
  const pending = Object.fromEntries(
    many(".credential input").map((x) => [x.id, x.value]),
  );
  const out = $("#verifyResult");
  if (out) out.textContent = "正在更新站点…";
  if (el) el.disabled = true;
  try {
    db = await api("configure", args);
  } catch (err) {
    if (out?.isConnected) {
      out.className = "error";
      out.textContent = err.message;
      return;
    }
    throw err;
  } finally {
    if (el) el.disabled = false;
  }
  const id = args.action === "new" ? db.services.at(-1).id : site;
  render();
  await save();
  if (!modal.open) return toast("站点已更新");
  settings("model", id);
  if (id === serviceId && ["verify", "activate"].includes(args.action))
    for (const [field, v] of Object.entries(pending))
      if (
        $("#" + field) &&
        (!field.startsWith(args.kind) || args.action === "activate")
      )
        $("#" + field).value = v;
  const msg = args.clear
    ? "已移除本站密钥"
    : args.action === "verify"
      ? "已验证并保存 · " +
        serviceById(serviceId).keys[args.kind].models.length +
        " 个模型"
      : "设置已更新";
  $("#verifyResult").textContent = msg;
}
async function archive(action) {
  await save();
  const out = $("#backupMessage");
  out.textContent = "请选择文件夹…";
  archiveBusy = true;
  many("button", modal).forEach((b) => (b.disabled = true));
  try {
    const res = await api("transfer", action);
    if (!res) {
      out.textContent = "已取消";
      return;
    }
    if (action === "restore") {
      db = await api("init");
      state = db.state;
      search = "";
      indexCache = null;
      serviceId = null;
      await api("theme", state.light !== false);
      render();
      settings("archive");
      $("#backupMessage").textContent =
        "恢复完成，已校验 " +
        res.count +
        " 份素材并恢复 " +
        res.projects +
        " 个项目。";
    } else
      out.textContent =
        "备份完成 · 共 " + res.count + " 份独立原件。" + res.folder;
  } catch (err) {
    out.textContent = err.message;
  } finally {
    archiveBusy = false;
    many("button", modal).forEach((b) => (b.disabled = false));
  }
}
studio.progress(({ step, total }) => {
  const out = $("#backupMessage");
  if (out) out.textContent = "正在复制并校验原件　" + step + " / " + total;
});

let indexCache,
  libFilters = {},
  productsDraft,
  libObserver;
function catalog() {
  if (indexCache?.db !== db)
    indexCache = { db, value: Catalog.index(state, db) };
  return indexCache.value;
}
function touchMedia(keys) {
  state.usage ??= {};
  for (const k of keys) state.usage[k] = Date.now();
  indexCache = null;
}
function thumb(k) {
  const f = asset(k);
  if (!f || f.missing) return ico("file-question");
  if (f.type === "audio") return ico("audio-lines");
  if (f.type === "video")
    return `<video src="${local(k)}#t=0.05" muted preload="metadata"></video>`;
  return `<img loading="lazy" decoding="async" draggable="false" alt="${esc(f.name)}" src="aistudio://thumb/${k}">`;
}
function selectMenu(field, label, items, value) {
  return `<select aria-label="${label}" data-filter="${field}">${[["", label], ...items].map(([k, v]) => `<option value="${esc(k)}" ${k === value ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>`;
}
function library(select = false, filter, keep = false) {
  if (!keep) {
    basket = [];
    libFilters =
      canvas() && P().agent ? { project: P().id } : { source: "local" };
    indexCache = null;
  }
  choosing = select;
  const picking = select === "product",
    imageOnly = select && !picking && D()?.type === "image";
  tab = imageOnly
    ? "image"
    : filter ||
      ["image", "video", "audio"].find((k) =>
        db.assets.some((f) => !f.trash && f.type === k),
      ) ||
      "image";
  const info = catalog(),
    products = state.products || [];
  const opts = [
    ["product", "全部商品", products.map((x) => [x.id, Catalog.format(x)])],
    ["project", "全部项目", state.projects.map((p) => [p.id, p.name])],
    [
      "source",
      "全部来源",
      [
        ["local", "本地导入"],
        ["generated", "工作台生成"],
        ["copies", "相同内容"],
      ],
    ],
    [
      "period",
      "不限时间",
      [
        ["1", "24 小时内使用"],
        ["7", "7 天内使用"],
        ["30", "30 天内使用"],
      ],
    ],
    [
      "sort",
      "最新入库",
      [
        ["recent", "最近使用"],
        ["name", "名称排序"],
        ["size", "大文件优先"],
      ],
    ],
  ];
  const stats = `<span class="storage">${ico("hard-drive")}原件 ${formatSize(info.physical)} · 已复用 ${formatSize(info.logical - info.physical)}</span>`;
  show(
    picking ? "关联商品素材" : select ? "选择参考素材" : "素材库",
    `<div class="libbar">${tab === "trash" ? "" : btn("origin", "本地素材", "folder", libFilters.source === "local" ? "active" : "plain", "local") + btn("origin", "生成", "sparkles", libFilters.source === "generated" ? "active" : "plain", "generated")}${(imageOnly ? ["image"] : ["image", "video", "audio"]).map((k) => btn("libtab", names[k] + " " + info.rows.filter((x) => !x.f.trash && x.f.type === k && (!libFilters.source || libFilters.source === "copies" || x.source === libFilters.source)).length, k === "image" ? "image" : k === "video" ? "film" : "music", tab === k ? "active" : "plain", k)).join("")}${select ? "" : btn("libtab", "回收站", "trash-2", tab === "trash" ? "active" : "plain", "trash")}${gap}${!select ? btn("products", "商品档案", "package", "plain") : ""}${btn("import", "本地导入", "plus", select ? "soft" : "purple", picking ? "product" : select ? "choose" : "library")}${select ? btn("apply", picking ? "确认关联 (" + basket.length + ")" : "添加所选 (" + basket.length + ")", "check", "purple") : ""}</div>
 <div class="filters"><label>${ico("search")}<input id="fileSearch" aria-label="搜索素材" placeholder="名称、SKU、标签或项目" value="${esc(libFilters.query)}"></label>${opts.map(([k, v, x]) => selectMenu(k, v, x, libFilters[k])).join("")}${sq("resetFilter", "rotate-ccw", "", "清除筛选")}</div>
 <div class="tiles"><div class="vSpace"></div></div><div class="libFoot"><span id="matchCount"></span>${gap}${select ? (picking ? btn("returnProduct", "返回商品", "", "mini") : "双击快速添加 · Enter 确认多选") : stats + btn("dedup", "去重整理", "copy-check", "plain mini") + btn("settingsPage", "备份迁移", "archive", "plain mini", "archive")}</div>`,
    true,
  );
  modal.classList.add("libraryPage");
  const grid = $(".tiles");
  grid.onscroll = () => drawTiles(false);
  libObserver?.disconnect();
  libObserver = new ResizeObserver(() => {
    if (grid.isConnected) drawTiles(true);
  });
  libObserver.observe(grid);
  filterLibrary();
}
function tile(x) {
  const { f, copies, products } = x,
    i = basket.indexOf(f.id);
  const title = products.length
    ? products.map((p) => p.sku).join(" · ")
    : x.source === "generated"
      ? "工作台生成"
      : "本地导入";
  const ops = f.trash
    ? btn("recover", "恢复", "undo", "mini", f.id) +
      btn("purge", "永久删除", "trash-2", "danger mini", f.id)
    : choosing
      ? btn(
          "toggle",
          i >= 0 ? "已选 " + (i + 1) : "选择",
          "check",
          "mini",
          f.id,
        ) + sq("preview", "expand", f.id, "预览")
      : sq("fileInfo", "info", f.id, "素材信息与引用去向") +
        sq("link", "link-2", f.id, "复制直链") +
        sq("use", "film", f.id, "作为视频参考") +
        (f.type === "image"
          ? sq("asImage", "image-plus", f.id, "图生图参考")
          : "") +
        sq("board", "panels-top-left", f.id, "发送到画布");
  return `<article class="tile ${i >= 0 ? "chosen" : ""}" data-key="${f.id}"><div class="picture" data-act="${choosing ? "toggle" : "preview"}" data-id="${f.id}">${thumb(f.id)}</div>
 <p class="clip" title="${esc(f.name)}">${esc(f.name)}</p>
 <small class="tileMeta"><span class="clip">${esc(title)}</span>${gap}${f.missing ? "缺失" : copies > 1 ? "相同 " + copies + " 份" : formatSize(f.bytes)}</small>
 ${!choosing && !f.trash ? '<div class="fileOps">' + sq("renameFile", "pencil", f.id, "重命名") + sq("trashFile", "trash-2", f.id, "移入回收站") + "</div>" : ""}<div class="row">${ops}</div></article>`;
}
let matching = [],
  gridPage = "";
function filterLibrary() {
  matching = Catalog.filter(catalog(), { ...libFilters, tab });
  $("#matchCount").textContent =
    matching.length + " 份" + (tab === "trash" ? "已删除素材" : names[tab]);
  $(".tiles").scrollTop = 0;
  drawTiles(true);
}
function drawTiles(force) {
  const grid = $(".tiles"),
    space = $(".vSpace");
  if (!grid || !space) return;
  const cols = Math.max(1, Math.floor((grid.clientWidth + 12) / 201)),
    step = 259;
  const first = Math.max(0, Math.floor(grid.scrollTop / step) - 1),
    end = first + Math.ceil(grid.clientHeight / step) + 3;
  const marker = first + "-" + end + "-" + cols;
  if (!force && marker === gridPage) return;
  gridPage = marker;
  if (!matching.length) {
    space.style.cssText = "";
    space.innerHTML =
      '<div class="noMatch">' +
      ico("folder-search") +
      "<b>暂无匹配素材</b><small>试试其他关键词或清除筛选</small></div>";
  } else {
    space.style.height = Math.ceil(matching.length / cols) * step - 12 + "px";
    space.innerHTML = `<div class="vRows" style="top:${first * step}px;grid-template-columns:repeat(${cols},minmax(0,1fr))">${matching
      .slice(first * cols, end * cols)
      .map(tile)
      .join("")}</div>`;
  }
  drawIcons(space);
}
function fileInfo(id, remove = false) {
  const x = catalog().byId.get(id),
    f = x.f;
  const blocked =
    x.products.length ||
    [...x.used.values()].some((s) => [...s].some((y) => y !== "生成作品"));
  const links =
    [...x.used]
      .map(([k, uses]) =>
        btn(
          "goProject",
          state.projects.find((p) => p.id === k).name +
            " · " +
            [...uses].join("、"),
          "arrow-up-right",
          "plain jump",
          k,
        ),
      )
      .join("") +
    x.products
      .map((c) =>
        btn("editProduct", Catalog.format(c), "package", "plain jump", c.id),
      )
      .join("");
  show(
    remove ? "永久删除这份素材？" : "素材信息",
    `<div class="infoAsset"><span>${thumb(id)}</span><div><b>${esc(f.name)}</b><small>${f.ext.toUpperCase()} · ${formatSize(f.bytes)} ${f.width ? " · " + f.width + " × " + f.height : ""}</small><small>${x.copies > 1 ? "同内容共 " + x.copies + " 份，其他名称和引用不受影响" : "独立原件"}</small></div></div><h4>引用去向</h4>${links || '<p class="hint">暂无关联项目或商品</p>'}
 ${remove ? '<p class="hint">' + (blocked ? "请先处理上面的商品、项目或历史引用。" : "本条素材和对应成品将永久移除，无法撤销。") + "</p>" : '<label class="formStack">素材标签<input id="assetTags" value="' + esc((f.labels || []).join("、")) + '" maxlength="160" placeholder="如，白底图、实拍、主图"></label>'}
 <div class="row">${btn("backLib", "返回素材库", "arrow-left", "plain") + gap + (remove ? (blocked ? "" : btn("destroy", "永久删除", "trash-2", "danger", id)) : btn("saveTags", "保存标签", "check", "purple", id))}</div>`,
  );
}
function suggest(query = "", subset = null) {
  const d = D(),
    box = $("#suggest"),
    q = Catalog.norm(query),
    idx = catalog();
  if (!box || !d) return;
  delete box.dataset.issue;
  box.dataset.fromShot = document.activeElement?.dataset?.shot || "";
  const held = new Set(d.refs),
    projectMap = canvas() ? shelfIndex(P()) : null;
  const items = [
    ...d.refs.map((k) => idx.byId.get(k)),
    ...idx.rows.filter((x) => !held.has(x.f.id)),
  ].filter(
    (x) =>
      x &&
      !x.f.trash &&
      (!canvas() || projectMap.has(x.f.id) || held.has(x.f.id)) &&
      (!subset || subset.includes(x.f.id)) &&
      (d.type === "video" || x.f.type === "image") &&
      (x.terms.includes(q) ||
        (canvas() &&
          projectMap
            .get(x.f.id)
            ?.some((r) =>
              Catalog.norm(
                [r.role_name, r.tags, r.version_id].join(" "),
              ).includes(q),
            )) ||
        Catalog.norm(d.aliases?.[x.f.id]).includes(q)),
  );
  if (canvas() && state.folded && selected()?.d && !selected().note) {
    const n = selected();
    showDeck(n.id);
    const node = shotField(n.id)?.closest(".node");
    node?.classList.remove("deckClosed");
    box.dataset.fromShot = n.id;
  }
  mountSuggestions(box, box.dataset.fromShot);
  suggestionGroups(box, items, held, d, projectMap);
  drawIcons(box);
}

const catalogFields = {
  name: "商品名",
  sku: "商品编码 / SKU",
  spec: "规格",
  pack: "包装版次",
  tags: "检索标签",
  points: "卖点",
  forbid: "禁用词",
};
const productById = (id) => state.products?.find((x) => x.id === id);
function products() {
  const items = state.products || [];
  show(
    "商品档案",
    `<div class="row"><label class="quickFind">${ico("search")}<input id="productSearch" placeholder="搜索商品、编码或规格"></label>${gap}${btn("editProduct", "新建商品", "plus", "purple")}</div>
 <div class="productsList">${items.map((x) => `<article data-product="${x.id}"><span class="productCover">${thumb(x.main)}</span><div><b>${esc(x.name)}</b><p>${esc([x.sku, x.spec, x.pack].filter(Boolean).join(" · "))}</p><small>档案 V${x.revision} · ${x.media.length} 份素材　${esc(x.tags)}</small></div><div class="row">${sq("editProduct", "pencil", x.id, "修改商品") + sq("copyProduct", "copy", x.id, "复制为新规格") + sq("deleteProduct", "trash-2", x.id, "删除档案")}</div>${btn("applyProduct", "套用", "arrow-up-right", "soft", x.id)}</article>`).join("") || '<div class="noMatch">' + ico("package-open") + "<b>还没有商品档案</b><small>按规格绑定主参考，保存卖点与包装版次</small></div>"}</div>
 <div class="row"><small>更新档案只影响下次套用，已选参考和历史作品保持原样。</small>${gap}${btn("library", "素材库", "folder-open", "plain")}</div>`,
    true,
  );
}
function readProduct() {
  for (const k in catalogFields) productsDraft[k] = $("#p_" + k).value.trim();
  productsDraft.main = $("#mainImage").value;
}
function editProduct(item) {
  productsDraft = item;
  const associated = item.media.map(asset).filter(Boolean),
    images = associated.filter((f) => f.type === "image" && !f.trash);
  if (!images.some((x) => x.id === item.main)) item.main = images[0]?.id || "";
  show(
    item.id ? "编辑商品档案" : "新建商品档案",
    `<div class="productForm"><div class="inputGrid">${Object.entries(
      catalogFields,
    )
      .map(
        ([k, v]) =>
          `<label>${v}${["name", "sku", "spec"].includes(k) ? " *" : ""}<input id="p_${k}" maxlength="${k === "points" ? 480 : 120}" value="${esc(item[k])}" placeholder="${{ spec: "例如，500g", tags: "如，新品、主推款", pack: "例如，第二版", forbid: "多个词用逗号分隔", points: "展示时要突出的产品特点" }[k] || "请输入" + v}"></label>`,
      )
      .join("")}</div>
 <div class="productSide"><div class="mainPreview">${item.main ? thumb(item.main) : ico("image-plus")}</div><label>主参考图<select id="mainImage">${images.map((f) => `<option value="${f.id}" ${item.main === f.id ? "selected" : ""}>${esc(f.name)}</option>`).join("") || '<option value="">请先关联图片</option>'}</select></label>
 ${btn("productFiles", "关联素材（" + associated.length + "）", "folder-open", "soft")}<small>在素材库中多选关联，再选一张主参考。套用时仅带入主参考。</small></div></div>
 <div class="row">${btn("products", "返回", "arrow-left", "plain") + gap + btn("saveProduct", "保存档案", "check", "purple")}</div>`,
    true,
  );
  $("#mainImage").onchange = (e) => {
    $(".mainPreview").innerHTML = thumb(e.target.value);
  };
}
function switchProduct(id) {
  const x = productById(id),
    old = D()?.product;
  if (!x.main || !asset(x.main) || asset(x.main).trash)
    return toast("请在档案中关联有效主参考");
  const template =
    old?.template || state.templates?.at(-1)?.text || Catalog.baseTemplate;
  const differences = Object.keys(catalogFields)
    .filter((k) => old && old[k] !== x[k])
    .map(
      (k) =>
        "<div><small>" +
        catalogFields[k] +
        "</small><span>" +
        esc(old[k] || "—") +
        "</span>" +
        ico("arrow-right") +
        "<span>" +
        esc(x[k] || "—") +
        "</span></div>",
    )
    .join("");
  show(
    "套用商品与提示词",
    `<div class="infoAsset"><span>${thumb(x.main)}</span><div><b>${esc(Catalog.format(x))}</b><small>档案 V${x.revision} · ${esc(asset(x.main).name)}</small></div></div>
 ${old ? '<details class="changes" open><summary>与当前分镜或草稿的差异</summary>' + differences + (old.main !== x.main ? "<p>主参考将一并更换</p>" : "") + "</details>" : ""}
 <div class="formStack"><div class="row"><b>提示词模板</b>${gap}<select id="templateVersion" aria-label="历史模板"><option value="">当前模板</option><option value="base">默认模板</option>${(
   state.templates || []
 )
   .map(
     (x, i) =>
       '<option value="' +
       i +
       '">V' +
       (i + 1) +
       " · " +
       esc(x.text.slice(0, 14)) +
       "</option>",
   )
   .reverse()
   .join("")}</select></div>
 <div class="row wrap">${Object.keys(Catalog.fields)
   .map((k) => btn("variable", k, "plus", "mini soft", k))
   .join("")}</div>
 <textarea id="templateBody" rows="3">${esc(template)}</textarea>
 <input id="composition" aria-label="构图" placeholder="填写构图" value="${esc(old?.frame ?? "正面特写，主体清晰，柔和自然光")}">
 <div id="productResult"></div>
 <small>套用将替换当前提示词和参考列表，锁定新主图。修改过的模板会自动另存版本。${canvas() && !D() ? "将创建新分镜。" : ""}</small>
 <div class="row">${btn("products", "返回", "arrow-left", "plain") + gap + btn("bindProduct", "确认套用", "check", "purple", id)}</div></div>`,
    true,
  );
  const update = () => {
    try {
      $("#productResult").textContent = composeProduct(x).prompt;
      $('[data-act="bindProduct"]').disabled = false;
    } catch (e) {
      $("#productResult").textContent = e.message;
      $('[data-act="bindProduct"]').disabled = true;
    }
  };
  $("#templateVersion").onchange = (e) => {
    $("#templateBody").value =
      e.target.value === ""
        ? template
        : e.target.value === "base"
          ? Catalog.baseTemplate
          : state.templates[Number(e.target.value)].text;
    update();
  };
  $("#templateBody").oninput = update;
  $("#composition").oninput = update;
  update();
}
function composeProduct(x) {
  const product = {
    ...x,
    frame: $("#composition").value.trim(),
    template: $("#templateBody").value.trim(),
  };
  delete product.media;
  return { product, prompt: Catalog.expand(product.template, product) };
}
function bindingChip(d) {
  if (!d.product) return "";
  const x = d.product;
  return `<div class="skuChip">${ico("package")}<button data-act="products" class="clip plain" title="${esc(Catalog.format(x))}">${esc(x.name)} · ${esc(x.spec)} · V${x.revision}</button>${sq("unbind", "x", "", "解除商品绑定，保留提示词和素材")}</div>`;
}
function bindProduct(id) {
  const { product, prompt } = composeProduct(productById(id));
  state.templates ??= [];
  let index = state.templates.findIndex((x) => x.text === product.template);
  if (index === -1) {
    state.templates.push({ text: product.template, created: Date.now() });
    index = state.templates.length - 1;
  }
  product.version = index + 1;
  if (!canvas()) P().backup = structuredClone(D());
  if (!D()) addNode();
  const d = D();
  for (const key of ["paused", "imageRefs", "videoRefs", "resolved"])
    delete d[key];
  Object.assign(d, {
    product,
    prompt,
    bindings: [],
    refs: [],
    pins: [product.main],
    aliases: { [product.main]: "主图" },
  });
  if (d.type === "video" && ["extend", "edit"].includes(d.mode))
    d.mode = "reference";
  close();
  addRefs([product.main]);
  toast("已套用 " + product.sku + " · 模板 V" + product.version);
}

const actions150 = {
  editShot(id) {
    chooseShot(id);
    shotField(id)?.focus();
  },
  tidy() {
    tidy();
  },
  undoTidy() {
    const p = P();
    for (const [id, x, y] of p.preLayout || []) {
      const n = p.nodes.find((t) => t.id === id);
      if (n) Object.assign(n, { x, y });
    }
    delete p.preLayout;
    board();
    fit();
  },
  settingsPage(id) {
    settings(id);
  },
  serviceSelect(id) {
    settings("model", id);
  },
  origin(id) {
    libFilters.source = id;
    library(choosing, tab, true);
  },
  newSite() {
    editSite();
  },
  editSite(id) {
    editSite(serviceById(id));
  },
  saveSite(id, el) {
    return updateService(
      {
        action: id ? "edit" : "new",
        site: id,
        name: $("#siteLabel").value,
        base: $("#siteBase").value,
      },
      el,
    );
  },
  removeSite(id) {
    show(
      "删除站点？",
      "<p>" +
        esc(serviceById(id).name) +
        " 和此站点的密钥将从本机移除。已保存的作品会保留，待查询或下载中断的任务将无法通过本站恢复。其他站点不会自动接管。</p><div class='row'>" +
        btn("settings", "取消") +
        gap +
        btn("confirmDeleteService", "确认删除", "trash-2", "danger", id) +
        "</div>",
    );
  },
  confirmDeleteService(site, el) {
    return updateService({ site, action: "remove" }, el);
  },
  clear(kind) {
    show(
      "移除" + names[kind] + "密钥？",
      "<p>" +
        esc(serviceById(serviceId).name) +
        " 的" +
        names[kind] +
        "密钥将移除。如有备用密钥，将启用列表第一条。</p><div class='row'>" +
        btn("settings", "取消") +
        gap +
        btn("confirmClear", "移除密钥", "trash-2", "danger", kind) +
        "</div>",
    );
  },
  confirmClear(kind, el) {
    return updateService({ site: serviceId, kind, clear: true }, el);
  },
  useSite(kind, el) {
    return updateService({ site: serviceId, action: "activate", kind }, el);
  },
  swapKey(id, el) {
    const [kind, i] = id.split("|");
    return updateService(
      { action: "swap", site: serviceId, kind, slot: +i },
      el,
    );
  },
  async forgetKey(id, el) {
    const [kind, i] = id.split("|");
    if (await askStudio("删除这条备用密钥？"))
      return updateService(
        { action: "forget", site: serviceId, kind, slot: +i },
        el,
      );
  },
  verify(kind, el) {
    return updateService(
      {
        site: serviceId,
        action: "verify",
        label: $("#" + kind + "Label").value.trim(),
        kind,
        value: $("#" + kind + "Key").value,
        offline: $("#" + kind + "Offline").checked,
        custom: $("#" + kind + "Models").value,
      },
      el,
    );
  },
  archive,
  fileInfo(id) {
    fileInfo(id);
  },
  async saveTags(id) {
    db = await api("manage", {
      id,
      labels: $("#assetTags")
        .value.split(/[,，、\s]+/)
        .filter(Boolean),
    });
    library(false, tab, true);
  },
  resetFilter() {
    libFilters = { source: "local" };
    library(choosing, tab, true);
  },
  async dedup() {
    const result = await api("consolidate");
    if (!result) return;
    db = await api("info");
    library(false, tab, true);
    toast(
      result.skipped
        ? "已整理 " + result.count + " 份，有占用中的副本暂未释放"
        : result.count
          ? "已整理 " + result.count + " 份，释放 " + formatSize(result.saved)
          : "没有额外副本，相同内容会共用原件",
    );
  },
  goProject(id) {
    const p = state.projects.find((x) => x.id === id);
    close();
    search = "";
    state.mode = p.mode;
    state.current[p.mode] = id;
    render();
    if (canvas()) fit();
    return save();
  },
  products,
  editProduct(id) {
    editProduct(structuredClone(productById(id) || { media: [] }));
  },
  copyProduct(id) {
    editProduct({
      ...structuredClone(productById(id)),
      id: null,
      sku: "",
      spec: "",
      revision: 0,
    });
  },
  productFiles() {
    readProduct();
    basket = productsDraft.media.filter((k) => asset(k) && !asset(k).trash);
    libFilters = { source: "local" };
    library("product", "image", true);
  },
  returnProduct() {
    editProduct(productsDraft);
  },
  deleteProduct(id) {
    show(
      "删除商品档案？",
      "<p>" +
        esc(Catalog.format(productById(id))) +
        "</p><p>保留原件、已套用的草稿和历史版本。</p><div class='row'>" +
        btn("products", "取消") +
        gap +
        btn("deleteProductOk", "删除档案", "trash-2", "danger", id) +
        "</div>",
    );
  },
  async deleteProductOk(id) {
    state.products = state.products.filter((x) => x.id !== id);
    await save();
    products();
  },
  async saveProduct() {
    readProduct();
    const x = productsDraft;
    state.products ??= [];
    if (!x.sku || !x.name || !x.spec)
      return toast("请填写商品名、商品编码和规格");
    if (
      state.products.some(
        (a) =>
          a.id !== x.id &&
          Catalog.norm(x.sku) === Catalog.norm(a.sku) &&
          a.spec === x.spec,
      )
    )
      return toast("该编码和规格已有档案，请编辑已有档案");
    x.id ??= uid();
    x.revision = (x.revision || 0) + 1;
    state.products = [x, ...state.products.filter((a) => a.id !== x.id)];
    await save();
    products();
  },
  applyProduct(id) {
    switchProduct(id);
  },
  bindProduct,
  variable(id) {
    const t = $("#templateBody");
    t.setRangeText("{{" + id + "}}", t.selectionStart, t.selectionEnd, "end");
    t.focus();
    t.oninput();
  },
  unbind() {
    delete D().product;
    refreshControls();
    return save();
  },
};
function checkImport(ids) {
  const n = ids.filter((k) => asset(k)?.blob).length;
  if (n) setTimeout(() => toast(n + " 份素材内容相同，已共用本机文件"), 70);
}
document.addEventListener("change", (e) => {
  const k = e.target.dataset.filter;
  if (k) {
    libFilters[k] = e.target.value;
    if (k === "source") return library(choosing, tab, true);
    filterLibrary();
  }
});
document.addEventListener("focusin", (e) => {
  if (e.target.dataset.shot) chooseShot(e.target.dataset.shot);
});
document.addEventListener("selectionchange", () => {
  const t = document.activeElement;
  if (!t?.dataset?.shot || t.dataset.shot !== P()?.sel) return;
  const peer = mountPrompt();
  if (
    peer &&
    peer.value === t.value &&
    peer.selectionStart !== t.selectionStart
  )
    peer.setSelectionRange(t.selectionStart, t.selectionEnd);
});
function askStudio(message, detail = "", yes = "确定") {
  return new Promise((resolve) => {
    const box = document.createElement("dialog");
    box.className = "pmConfirm";
    box.innerHTML =
      '<div class="row">' +
      ico("circle-help") +
      "<b>请确认操作</b></div><p>" +
      esc(message) +
      "</p><small>" +
      esc(detail) +
      '</small><form method="dialog" class="row">' +
      gap +
      '<button autofocus value="cancel">取消</button><button class="purple" value="yes">' +
      esc(yes) +
      "</button></form>";
    box.onclose = () => {
      box.remove();
      resolve(box.returnValue === "yes");
    };
    document.body.append(box);
    box.showModal();
    icons();
  });
}
function foldPanel() {
  const area = $(".canvas"),
    plane = $(".plane"),
    inspector = $(".inspector");
  inspector.id = "shot-inspector";
  const b =
    plane.querySelector(".panelFlip") || document.createElement("button");
  b.className = "panelFlip";
  b.type = "button";
  b.setAttribute("aria-controls", inspector.id);
  b.setAttribute("aria-expanded", String(!state.folded));
  b.title = state.folded ? "展开右侧栏" : "隐藏右侧栏";
  b.setAttribute("aria-label", b.title);
  b.innerHTML = ico(state.folded ? "chevron-left" : "chevron-right");
  area.classList.toggle("compactPanel", !!state.folded);
  if (!b.isConnected) plane.append(b);
  drawIcons(b);
  b.onclick = () => {
    state.folded = !state.folded;
    foldPanel();
    save();
  };
}
document.addEventListener(
  "keydown",
  (e) => {
    if (e.isComposing || e.repeat || $(".pmConfirm") || working) return;
    if (modal.open) {
      if (
        e.key === "Enter" &&
        $(".libbar") &&
        choosing &&
        basket.length &&
        !e.target.closest("button,select,textarea")
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        act("apply");
      }
      return;
    }
    if (
      canvas() &&
      selected() &&
      ["Delete", "Backspace"].includes(e.key) &&
      !e.target.closest("input,textarea,select,[contenteditable]")
    ) {
      e.preventDefault();
      e.stopImmediatePropagation();
      act("drop", P().sel);
    }
  },
  true,
);
document.addEventListener("dblclick", (e) => {
  const tile = e.target.closest(".tile");
  if (
    !tile ||
    !choosing ||
    !$(".libbar") ||
    !e.target.closest('[data-act="toggle"]')
  )
    return;
  if (!basket.includes(tile.dataset.key)) basket.push(tile.dataset.key);
  act("apply");
});
async function joinCards(a, b) {
  try {
    const p = P();
    linkFlow(p, a, b);
    p.sel = b.id;
    board();
    icons();
    await save();
  } catch (e) {
    toast(e.message);
  }
}
document.addEventListener(
  "pointerdown",
  (e) => {
    const edge = e.target.closest("[data-edge]"),
      port = e.target.closest(".jack");
    if (e.button || (!port && !edge) || working) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const p = P(),
      find = (id) => p.nodes.find((n) => n.id === id);
    if (edge) {
      if (!e.target.closest(".snip")) return;
      const [a, b] = edge.dataset.edge.split("|").map(find);
      if (!a || !b) return;
      const ref = !edge.classList.contains("manual");
      if (!ref) {
        cutFlow(p, a, b);
        board();
        save();
        return;
      }
      askStudio(
        "断开连线并移除此镜头中的参考和 @ 引用？",
        "保留两端节点和素材库原件。",
        "断开连线",
      ).then((ok) => {
        if (!ok || p !== P()) return;
        const k = result(a);
        cutFlow(p, a, b);
        if (b.d.product?.main === k) delete b.d.product;
        for (const field of ["pins", "paused", "videoRefs", "imageRefs"])
          if (b.d[field]) b.d[field] = b.d[field].filter((x) => x !== k);
        board();
        icons();
        save();
      });
      return;
    }
    const a = find(port.closest(".node").dataset.node),
      r = port.getBoundingClientRect(),
      x = r.left + r.width / 2,
      y = r.top + r.height / 2;
    const g = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    g.classList.add("draftWire");
    document.body.append(g);
    function move(t) {
      const m = (x + t.clientX) / 2;
      g.innerHTML =
        '<path fill="none" stroke="currentColor" stroke-width="2" d="M' +
        x +
        " " +
        y +
        " C" +
        m +
        " " +
        y +
        " " +
        m +
        " " +
        t.clientY +
        " " +
        t.clientX +
        " " +
        t.clientY +
        '"/>';
    }
    function end() {
      g.remove();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("blur", end);
      window.removeEventListener("pointercancel", end);
    }
    function up(t) {
      end();
      if (P() !== p) return;
      const dest = find(
        document.elementFromPoint(t.clientX, t.clientY)?.closest(".node")
          ?.dataset.node,
      );
      const left = port.classList.contains("left");
      if (dest && dest !== a)
        return left ? joinCards(dest, a) : joinCards(a, dest);
      const pop = document.createElement("div");
      pop.className = "nodePop";
      pop.popover = "auto";
      pop.style.left = Math.min(innerWidth - 202, t.clientX) + "px";
      pop.style.top = Math.min(innerHeight - 245, t.clientY) + "px";
      pop.innerHTML = "<small>添加节点</small>";
      const rect = $(".plane").getBoundingClientRect();
      for (const [kind, label, icon] of [
        ["image", "图片分镜", "image"],
        ["video", "视频分镜", "film"],
        ["text", "文本提示词", "type"],
        ["ref", "参考素材", "folder-open"],
        ["link", "连接已有节点", "link"],
      ]) {
        if (!left && kind === "ref") continue;
        const item = document.createElement("button");
        item.innerHTML = ico(icon) + label;
        item.onclick = () => {
          pop.hidePopover();
          p.sel = a.id;
          if (kind === "link")
            return act("connect", (left ? "left|" : "") + a.id);
          if (kind === "ref") {
            if (a.asset) {
              p.sel = null;
              board();
              icons();
            }
            return openShelf();
          }
          const n = addNode(null, draft(kind === "image" ? "image" : "video"));
          n.x =
            dest === a ||
            Math.hypot(t.clientX - e.clientX, t.clientY - e.clientY) < 6
              ? a.x +
                (port.classList.contains("left")
                  ? -cardWidth(n) - 60
                  : cardWidth(a) + 60)
              : (t.clientX - rect.left - p.x) / p.z;
          n.y =
            dest === a ||
            Math.hypot(t.clientX - e.clientX, t.clientY - e.clientY) < 6
              ? a.y
              : (t.clientY - rect.top - p.y) / p.z - 140;
          if (kind === "text") n.note = true;
          try {
            if (left) linkFlow(p, n, a);
            else linkFlow(p, a, n);
          } catch (err) {
            p.nodes = p.nodes.filter((x) => x !== n);
            p.sel = a.id;
            toast(err.message);
            return;
          }
          board();
          fit();
          icons();
          save();
          shotField(n.id)?.focus({ preventScroll: true });
        };
        pop.append(item);
      }
      document.body.append(pop);
      pop.ontoggle = (ev) => {
        if (ev.newState === "closed") pop.remove();
      };
      pop.showPopover();
      icons();
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("blur", end);
    window.addEventListener("pointercancel", end);
  },
  true,
);

function shotDeck(n, label, info) {
  const d = n.d,
    v = d.type === "video",
    id = n.id;
  const pick = (key, name, icon, help) =>
    btn("pickOption", name, icon, "", key, help);
  const model = db.models[d.type].includes(d.model)
    ? d.model
    : n.managed
      ? ""
      : db.models[d.type][0];
  const refs = d.refs
    .map(
      (k) =>
        `<button class="chipPic" title="${esc(refName(d, k))}" data-act="preview" data-id="${k}">${thumb(k)}</button>`,
    )
    .join("");
  const shape = v ? d.ratio : d.shape,
    has = !!model;
  return `<section class="shotDeck">
 <div class="deckBody">
 <div class="row deckAssets">${sq("nodeAdd", "plus", id, "添加参考素材")}<div class="chipScroll">${refs}</div>${gap}${sq("copyDeck", "copy", id, "复制提示词")}${sq("growDeck", "maximize-2", id, "展开提示词")}</div>
 <textarea rows="3" spellcheck="false" data-shot="${id}" aria-label="${esc(label)}提示词" placeholder="输入提示词，键入 @ 引用素材…">${esc(d.prompt)}</textarea>
 <div class="deckActions">${pick("type", "", v ? "video" : "image", "切换图片或视频")}${pick("model", model ? pretty(model) : "选择模型", "", model ? "选择模型 · " + pretty(model) : "选择模型")}${btn("formats", !shape || shape === "auto" ? "自动画幅" : shape)}
 ${v ? pick("resolution", d.resolution) + btn("deckTime", d.seconds === -1 ? "自动" : d.seconds + "s", "clock-3") : (has ? (imageProfile(model) && !imageProfile(model).sizes.length ? "" : pick("tier", d.imageSize || tier(model))) : "") + btn("quantity", (d.count || 1) + " 张")}
 ${sq("deckAt", "at-sign", id, "引用素材")}<span class="deckCost" title="${esc(info)}">${has ? esc(estimate(d).replace("预计 ", "")) : ""}</span>${btn(has ? "send" : "settings", "", has ? "arrow-up" : "key-round", "launch", "", has ? "生成" + names[d.type] : "配置 API")}</div>
 </div></section>`;
}
Object.assign(actions150, {
  selectShot(id) {
    showDeck(id);
  },
  foldDeck(id) {
    showDeck(openDeckId === id ? null : id);
    revealDeck();
    save();
  },
  async copyDeck(id) {
    const text = shotField(id)?.value;
    if (!text?.trim()) return toast("请先输入提示词");
    await api("copy", text);
    toast("已复制完整提示词");
  },
  growDeck(id) {
    const t = shotField(id);
    t.classList.toggle("roomy");
    t.focus({ preventScroll: true });
  },
  deckAt(id) {
    const t = shotField(id);
    t.focus({ preventScroll: true });
    mountPrompt().setSelectionRange(t.selectionStart, t.selectionEnd);
    suggest();
  },
  deckTime(id, el) {
    panel.deckAnchor = el;
    panel.showPopover();
    positionPanel();
  },
});
function credentialRow(site, k) {
  const current = site.keys[k],
    live = current && db.active[k] === site.id,
    extras = current?.backups || [],
    title = names[k];
  const status = live ? "使用中" : current ? "备用" : "未配置";
  return `<details class="credential keyDrawer" name="key-drawer" ${!current && k === "video" ? "open" : ""}>
 <summary>${ico(k === "video" ? "video" : "image")}<span><b>${title}密钥</b><small>${current ? esc(current.label && !/^密钥 \d{6}$/.test(current.label) ? current.label : "当前密钥") + " · " + current.models.length + " 个模型" + (extras.length ? " · " + extras.length + " 条备用" : "") : "添加后可使用" + title + "生成"}</small></span>${gap}<em class="${live ? "isLive" : ""}">${status}</em>${ico("chevron-down")}</summary>
 <div class="keyFields">
 ${
   current
     ? `<div class="row"><b class="clip">${esc(current.label || "默认密钥")}</b>${gap}${live ? "" : btn("useSite", "设为默认", "check", "soft mini", k)}${sq("clear", "trash-2", k, "移除当前密钥")}</div>
 ${extras.map((v, i) => '<div class="row"><span class="clip">' + esc(v || "备用密钥") + "</span>" + gap + btn("swapKey", "切换", "repeat", "mini soft", k + "|" + i) + sq("forgetKey", "trash-2", k + "|" + i, "删除备用密钥") + "</div>").join("")}
 ${btn("directoryAI", "管理模型 · " + (current.directory?.length || 0) + " 个发现", "sliders-horizontal", "mini", k)}<small>${current.offline ? "未查询目录" : "已查询目录"} · 生成能力以实际测试为准</small><details class="customModels"><summary>查看可用模型（${current.models.length}）</summary><div class="modelChips">${current.models.map((m) => "<span>" + esc(pretty(m)) + "</span>").join("")}</div></details>`
     : ""
 }
 <details class="addSecret" ${!current ? "open" : ""}><summary>${current ? "添加或重新验证密钥" : "配置密钥"}</summary>
 <label><input type="checkbox" id="${k}Offline" ${current?.offline ? "checked" : ""}> 无 /models，仅加密保存，手动配置协议</label><input id="${k}Label" maxlength="24" placeholder="密钥备注（选填）">
 <div class="row secretInput"><input type="password" id="${k}Key" aria-label="${title} API Key" autocomplete="off" placeholder="${current ? "新密钥将启用，留空重新验证" : "粘贴本站的 API Key"}">${btn("verify", "验证并保存", "shield-check", "soft", k)}</div>
 <details class="customModels" ${current?.custom?.length ? "open" : ""}><summary>同协议模型 ID（选填）</summary><input id="${k}Models" value="${esc(current?.custom?.join(", "))}" placeholder="多个 ID 用逗号分开"><small>${k === "video" ? "需兼容 Seedance 视频接口" : "需兼容图片生成和编辑接口并返回 Base64 图片"}。验证只查询模型列表。</small></details></details>
 </div></details>`;
}

function mountSuggestions(box, source) {
  if (!canvas()) return;
  const card = source && shotField(source)?.closest(".shotDeck");
  if (card) card.append(box);
  else if (source && shotField(source)) shotField(source).after(box);
  else $(".inspector")?.querySelector(".promptbar")?.before(box);
}
function suggestionGroups(box, items, held, d, projectMap) {
  const groups = canvas()
    ? [
        ["当前参考", items.filter((x) => held.has(x.f.id))],
        ...Object.entries(kindsAI).map(([k, v]) => [
          v,
          items.filter(
            (x) =>
              !held.has(x.f.id) &&
              projectMap.get(x.f.id)?.some((r) => r.category === k),
          ),
        ]),
      ].filter((x) => x[1].length)
    : [
        ["当前参考", items.filter((x) => held.has(x.f.id))],
        [
          "本地导入",
          items.filter((x) => !held.has(x.f.id) && x.source !== "generated"),
        ],
        [
          "工作台生成",
          items.filter((x) => !held.has(x.f.id) && x.source === "generated"),
        ],
      ];
  box.innerHTML = "";
  if (!items.length) {
    box.innerHTML = "<small>没有匹配的素材</small>";
    return;
  }
  const tabs = document.createElement("div"),
    rows = document.createElement("div");
  tabs.className = "originTabs";
  rows.className = "mentionRows";
  box.append(tabs, rows);
  function open(i) {
    const list = groups[i][1];
    Array.from(tabs.children).forEach((b, j) =>
      b.setAttribute("aria-pressed", String(i === j)),
    );
    rows.innerHTML = "";
    rows.scrollTop = 0;
    let end = 0;
    function next() {
      const slice = list.slice(end, end + 30);
      end += slice.length;
      rows.insertAdjacentHTML(
        "beforeend",
        slice
          .map((x) => {
            const f = x.f,
              used = held.has(f.id),
              rr = canvas() ? projectMap.get(f.id) || [] : [],
              label =
                (used ? refName(d, f.id) : rr[0]?.role_name || f.name) +
                (rr.length
                  ? " · " + rr.map((r) => r.version_id).join("/")
                  : "");
            return `<div class="mentionLine"><button data-act="mention" data-id="${f.id}" title="${esc(f.name)}"><span class="refPic">${thumb(f.id)}</span><span class="clip">${esc(label)}</span><small>${names[f.type]}</small>${ico(used ? "at-sign" : "plus")}</button>${used ? sq("alias", "pencil", f.id, "改名") : ""}</div>`;
          })
          .join(""),
      );
      drawIcons(rows);
    }
    next();
    rows.onscroll = () => {
      if (
        end < list.length &&
        rows.scrollTop + rows.clientHeight >= rows.scrollHeight - 36
      )
        next();
    };
  }
  groups.forEach(([label, arr], i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.disabled = !arr.length;
    b.textContent = label + " " + arr.length;
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => open(i);
    tabs.append(b);
  });
  open(groups.findIndex((x) => x[1].length));
}
document.addEventListener(
  "keydown",
  (e) => {
    const box = $("#suggest");
    if (
      !box?.children.length ||
      e.isComposing ||
      e.target.tagName !== "TEXTAREA" ||
      e.ctrlKey ||
      e.shiftKey ||
      e.metaKey
    )
      return;
    const rows = many('[data-act="mention"]', box),
      index = rows.findIndex((b) => b.classList.contains("keyActive"));
    if (!rows.length) return;
    if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      const b =
        rows[
          index < 0
            ? e.key === "ArrowDown"
              ? 0
              : rows.length - 1
            : (index + rows.length + (e.key === "ArrowDown" ? 1 : -1)) %
              rows.length
        ];
      rows.forEach((it) => it.classList.toggle("keyActive", it === b));
      b.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && index >= 0) {
      e.preventDefault();
      rows[index].click();
    }
  },
  true,
);
document.addEventListener(
  "pointerdown",
  (e) => {
    const box = $("#suggest");
    if (
      box?.children.length &&
      !e.target.closest(
        "#suggest,textarea,[data-act=mentions],[data-act=deckAt]",
      )
    ) {
      box.replaceChildren();
      delete box.dataset.issue;
    }
  },
  true,
);

// Resize the media, keeping the opposite picture corner fixed in canvas space.
document.addEventListener(
  "pointerdown",
  (e) => {
    const corner = e.target.closest?.("[data-corner]");
    if (!corner || e.button !== 0 || working || !canvas()) return;
    const el = corner.closest(".node"),
      p = P(),
      n = p.nodes.find((item) => item.id === el.dataset.node);
    if (!n) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const pic = el.querySelector(".picture"),
      start = pic.getBoundingClientRect();
    const originX = n.x,
      originY = n.y,
      initial = mediaWidth(n),
      stored = n.mediaWidth,
      z = p.z,
      dir = corner.dataset.corner;
    const left = dir.endsWith("w"),
      top = dir.startsWith("n");
    const active = document.activeElement;
    if (active?.matches("textarea,input")) active.blur();
    if (p.sel !== n.id) {
      p.sel = n.id;
      for (const card of many(".world .node"))
        card.classList.toggle("selected", el === card);
      showDeck(null);
      inspect();
      icons();
    }
    el.classList.add("resizing");
    const place = (width) => {
      if (width == null) delete n.mediaWidth;
      else n.mediaWidth = Math.min(1200, Math.max(184, Math.round(width)));
      el.style.width = cardWidth(n) + "px";
      el.style.setProperty("--mediaWidth", mediaWidth(n) + "px");
      const now = pic.getBoundingClientRect();
      n.x +=
        ((left ? start.right : start.left) - (left ? now.right : now.left)) / z;
      n.y +=
        ((top ? start.bottom : start.top) - (top ? now.bottom : now.top)) / z;
      el.style.left = n.x + "px";
      el.style.top = n.y + "px";
      wires();
    };
    const move = (t) => {
      if (t.pointerId !== e.pointerId || !el.isConnected) return;
      const dx = (t.clientX - e.clientX) * (left ? -1 : 1),
        dy = (t.clientY - e.clientY) * (top ? -1 : 1);
      const delta =
        Math.abs(dx) >= Math.abs(dy)
          ? dx
          : (dy * start.width) / Math.max(1, start.height);
      place(initial + delta / z);
    };
    function stop(t) {
      if (t.pointerId !== undefined && t.pointerId !== e.pointerId) return;
      for (const k of ["pointerup", "pointercancel", "blur"])
        window.removeEventListener(k, stop, true);
      window.removeEventListener("pointermove", move, true);
      el.classList.remove("resizing");
      if (t.type === "pointercancel") {
        place(stored);
        n.x = originX;
        n.y = originY;
      }
      if (P() === p && el.isConnected) save();
    }
    if (e.isTrusted) corner.setPointerCapture(e.pointerId);
    window.addEventListener("pointermove", move, true);
    for (const k of ["pointerup", "pointercancel", "blur"])
      window.addEventListener(k, stop, true);
  },
  true,
);
document.addEventListener("dblclick", (e) => {
  const corner = e.target.closest?.("[data-corner]");
  if (!corner || working) return;
  const n = P().nodes.find(
    (item) => item.id === corner.closest(".node").dataset.node,
  );
  if (!n) return;
  const width = cardWidth(n);
  delete n.mediaWidth;
  n.x += (width - cardWidth(n)) / 2;
  board();
  icons();
  save();
});
