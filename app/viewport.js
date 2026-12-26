// Keyed nodes, measured ports and incident edges stay alive between frames.
const portLinks = new Map(),
  edgesByKey = new Map();
let graphRoot,
  moveFrame,
  viewFrame,
  viewTimer,
  spaceDown = false,
  resizeFrame,
  queuedMotion;
function deferViewSave() {
  clearTimeout(viewTimer);
  viewTimer = setTimeout(() => {
    if (drag || queuedMotion) return deferViewSave();
    save().catch((e) => toast(e.message));
  }, 300);
}
function poster(f, play = false) {
  if (!f || f.missing)
    return (
      '<span class="offline" ' +
      (f ? 'data-act="relocateCover" data-id="' + esc(f.id) + '"' : "") +
      ">文件缺失（可重定位或删除）</span>"
    );
  const id = esc(f.id);
  const content =
    '<img class="still" draggable="false" decoding="async" loading="lazy" src="aistudio://thumb/' +
    id +
    '" data-file="' +
    id +
    '" alt="' +
    esc(f.name) +
    '">' +
    (f.type === "video"
      ? '<span class="playTag" ' +
        (play
          ? 'role="button" tabindex="0" data-act="preview" data-id="' + id + '"'
          : "") +
        ' aria-label="播放">▶</span>'
      : "");
  return f.type === "video"
    ? '<span class="videoCover">' + content + "</span>"
    : content;
}
document.addEventListener(
  "error",
  (e) => {
    const el = e.target;
    if (!el.matches?.("img.still")) return;
    const hint = document.createElement("span");
    hint.className = "offline";
    hint.dataset.act = "relocateCover";
    hint.dataset.id = el.dataset.file;
    hint.textContent = "文件缺失或封面不可用（可重定位或删除）";
    if (el.nextElementSibling?.matches(".playTag"))
      el.nextElementSibling.remove();
    el.replaceWith(hint);
  },
  true,
);
function releasePlayers(box) {
  for (const v of box.querySelectorAll("video")) {
    v.pause();
    v.removeAttribute("src");
    v.load();
    v.remove();
  }
}
function diffWorld(p, world) {
  if (graphRoot !== world) {
    graphRoot = world;
    portLinks.clear();
    edgesByKey.clear();
    world.insertAdjacentHTML(
      "afterbegin",
      '<svg class="wires"><defs><marker id="flowArrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0 0L7 3.5 0 7 2 3.5Z" fill="#92acff"/></marker></defs></svg>',
    );
  }
  const old = new Map(
    Array.from(world.children)
      .slice(1)
      .map((el) => [el.dataset.node || "b" + el.dataset.id, el]),
  );
  const { cards, groups } = flowDisplay(p, true);
  const sync = (id, signature, html, n) => {
    let el = old.get(id);
    old.delete(id);
    if (el?.signature !== signature) {
      const t = document.createElement("template");
      t.innerHTML = html().trim();
      const next = t.content.firstElementChild;
      next.signature = signature;
      if (el) el.replaceWith(next);
      else world.append(next);
      el = next;
    }
    if (n) {
      el.classList.toggle("selected", n.id === p.sel);
      el.style.left = n.x + "px";
      el.style.top = n.y + "px";
    }
  };
  for (const n of cards) {
    const f = asset(result(n)),
      v = versions(n);
    const sig = JSON.stringify([
      n.d,
      n.asset,
      n.note,
      n.title,
      n.order,
      n.mediaWidth,
      n.adopt,
      n.stale,
      n.foldRefs,
      n.origin,
      n.dep,
      n.bindingsAI,
      f?.name,
      f?.missing,
      f?.id,
      v.map((t) => [
        t.id,
        t.status,
        t.modified,
        t.progress,
        t.phase,
        t.error,
        t.transferStep,
        t.result,
      ]),
      n.d?.refs?.map((k) => [asset(k)?.name, asset(k)?.missing]),
      p.agent,
    ]);
    sync(n.id, sig, () => drawCard(n), n);
  }
  for (const html of groups)
    sync("b" + html.match(/data-id="([^"]+)"/)[1], html, () => html);
  for (const el of old.values()) el.remove();
}
function shape(edge) {
  const { from, to, ports, el } = edge;
  const x = edge.bundle
      ? (to.bundle?.x ?? to.x - 198) + 154
      : from.x + ports[0],
    y = edge.bundle ? (to.bundle?.y ?? to.y + 32) + 76 : from.y + ports[1],
    r = to.x + ports[2],
    s = to.y + ports[3];
  const delta = Math.max(58, Math.abs(r - x) * 0.4);
  const d =
    "M" + x + "," + y + " C" + [x + delta, y, r - delta, s, r, s].join(" ");
  if (edge.last === d) return;
  edge.last = d;
  const parts = el.children;
  parts[0].setAttribute("d", d);
  parts[1].setAttribute("d", d);
  for (const [i, a, b] of [
    [2, x, y],
    [3, r, s],
  ]) {
    parts[i].setAttribute("cx", a);
    parts[i].setAttribute("cy", b);
  }
  parts[4].setAttribute(
    "transform",
    "translate(" + (x + r) / 2 + "," + (y + s) / 2 + ")",
  );
}
function wireGraph() {
  const svg = $(".wires");
  if (!svg) return;
  const p = P(),
    nodes = p.nodes,
    byId = new Map(nodes.map((n) => [n.id, n])),
    ports = new Map(),
    alive = new Set();
  portLinks.clear();
  svg.classList.toggle("hasFocus", !!p.sel);
  for (const el of many(".world .node")) {
    const visual = el.querySelector(".shotVisual");
    const pos = (side) => {
      const j = visual.querySelector(side);
      return [
        visual.offsetLeft + j.offsetLeft + j.offsetWidth / 2,
        visual.offsetTop + j.offsetTop,
      ];
    };
    ports.set(el.dataset.node, [...pos(".right"), ...pos(".left")]);
  }
  function line(from, to, manual = false, bundle = false) {
    if (
      !from ||
      !to ||
      (!bundle && from === to) ||
      !ports.has(from.id) ||
      !ports.has(to.id)
    )
      return;
    const key = (bundle ? "bundle:" : "") + from.id + "|" + to.id;
    if (alive.has(key)) return;
    alive.add(key);
    let edge = edgesByKey.get(key);
    if (!edge) {
      const el = document.createElementNS("http://www.w3.org/2000/svg", "g");
      if (!bundle) el.dataset.edge = key;
      el.innerHTML =
        '<path class="wireHit" fill="none"/><path class="wireInk" fill="none"/><circle r="4"/><circle r="4"/><g class="snip"><title>断开连线</title><circle r="11"/><path d="M-3 -3L3 3M3 -3L-3 3"/></g>';
      svg.append(el);
      edge = { el };
      edgesByKey.set(key, edge);
    }
    const flow = manual && !from.asset;
    edge.el.setAttribute(
      "class",
      (flow ? "manual" : "reference") +
        ([from.id, to.id].includes(p.sel) ? " lit" : "") +
        (bundle ? " bundled" : ""),
    );
    edge.el.children[1].setAttribute(
      "marker-end",
      flow ? "url(#flowArrow)" : "none",
    );
    Object.assign(edge, {
      from,
      to,
      bundle,
      ports: [...ports.get(from.id).slice(0, 2), ...ports.get(to.id).slice(2)],
    });
    for (const id of [from.id, to.id]) {
      if (!portLinks.has(id)) portLinks.set(id, new Set());
      portLinks.get(id).add(edge);
    }
    shape(edge);
  }
  for (const [a, b] of p.edges || []) line(byId.get(a), byId.get(b), true);
  for (const n of nodes) {
    const folded = foldedImages(n);
    if (folded.length) line(n, n, false, true);
    for (const k of n.d?.refs || [])
      if (!folded.includes(k) && !n.feed?.includes(k))
        line(
          nearby(nodes, n, k) ||
            nodes.find((o) => o !== n && o.d && result(o) === k),
          n,
        );
    if (n.dep) line(findShot(p, n.dep.shot_id), n, true);
  }
  for (const [key, e] of edgesByKey)
    if (!alive.has(key)) {
      e.el.remove();
      edgesByKey.delete(key);
    }
}
function requestWires() {
  if (!resizeFrame)
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      if (canvas() && !drag) wireGraph();
    });
}
function paintView() {
  viewFrame = 0;
  if (!canvas() || !$(".world")) return;
  const p = P(),
    plane = $(".plane"),
    world = $(".world");
  world.style.transform =
    "translate3d(" + p.x + "px," + p.y + "px,0) scale(" + p.z + ")";
  plane.classList.toggle("overview", p.z < 0.45);
  let grid = 24 * Math.max(0.03, p.z || 1);
  while (grid < 16) grid *= 2;
  while (grid > 32) grid /= 2;
  const dots = plane.querySelector(".cineGrid");
  if (dots)
    dots.style.transform =
      "translate3d(" +
      ((p.x % grid) - grid) +
      "px," +
      ((p.y % grid) - grid) +
      "px,0) scale(" +
      grid / 16 +
      ")";
  const value = Math.round(p.z * 100) + "%",
    label = $("#scale");
  if (label.textContent !== value) label.textContent = value;
}
function scheduleView() {
  if (!viewFrame) viewFrame = requestAnimationFrame(paintView);
}
function pointerStart(e) {
  const b = e.target.closest(".plane");
  if (
    !b ||
    drag ||
    e.button > 1 ||
    e.target.closest(".dock,textarea,input,.boardIntro,#suggest")
  )
    return;
  const pan = e.button === 1 || spaceDown;
  if (
    !pan &&
    e.target.closest(
      ".offline,button,video,.shotDeck,.playTag,.jack,[data-corner],[data-edge]",
    )
  )
    return;
  if (pan) {
    e.preventDefault();
    e.stopImmediatePropagation();
  } else if (e.shiftKey) return;
  const el = !pan && e.target.closest(".node"),
    p = P(),
    n = el && p.nodes.find((o) => o.id === el.dataset.node);
  clearTimeout(viewTimer);
  clearTimeout(draftTimer);
  stopInline();
  drag = {
    p,
    n,
    el,
    b,
    pointer: e.pointerId,
    trusted: e.isTrusted,
    x: e.clientX,
    y: e.clientY,
    ox: p.x,
    oy: p.y,
    preview: e.target.closest(".picture"),
    pan,
    items: [],
    edges: new Set(),
  };
  if (n)
    for (const item of p.nodes)
      if (item === n || (groupSet.has(n.id) && groupSet.has(item.id))) {
        const card = nodeEl(item);
        if (!card) continue;
        drag.items.push({
          item,
          card,
          x: item.x,
          y: item.y,
          bundle: document.querySelector(
            '.refBundle[data-id="' + CSS.escape(item.id) + '"]',
          ),
        });
        for (const edge of portLinks.get(item.id) || []) drag.edges.add(edge);
      }
  if (e.isTrusted) b.setPointerCapture(e.pointerId);
}
function drawMotion() {
  moveFrame = 0;
  if (!drag || !queuedMotion) return;
  const { p, ox, oy, n, items, edges } = drag,
    { dx, dy } = queuedMotion;
  queuedMotion = null;
  if (!n) {
    p.x = ox + dx;
    p.y = oy + dy;
    paintView();
    return;
  }
  for (const { item, card, x, y, bundle } of items) {
    item.x = x + dx / p.z;
    item.y = y + dy / p.z;
    card.style.willChange = "transform";
    card.style.transform =
      "translate3d(" + dx / p.z + "px," + dy / p.z + "px,0)";
    if (bundle && !item.bundle) bundle.style.transform = card.style.transform;
  }
  for (const edge of edges) shape(edge);
}
function pointerMove(e) {
  if (!drag || drag.pointer !== e.pointerId || drag.trusted !== e.isTrusted)
    return;
  const dx = e.clientX - drag.x,
    dy = e.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 3) return;
  drag.moved = true;
  queuedMotion = { dx, dy };
  if (!moveFrame) moveFrame = requestAnimationFrame(drawMotion);
}
function pointerEnd(e) {
  if (e.type === "blur" && (e.target !== window || !drag?.trusted)) return;
  if (!drag || (e.pointerId != null && drag.pointer !== e.pointerId)) return;
  cancelAnimationFrame(moveFrame);
  drawMotion();
  const { n, p, preview, moved, pan, items } = drag;
  drag = null;
  for (const { item, card, bundle } of items) {
    card.style.left = item.x + "px";
    card.style.top = item.y + "px";
    card.style.transform = "";
    card.style.willChange = "";
    if (bundle && !item.bundle) {
      bundle.style.transform = "";
      bundle.style.left = item.x - 198 + "px";
      bundle.style.top = item.y + 32 + "px";
    }
  }
  if (!moved && !pan && e.type === "pointerup") {
    p.sel = n?.id || null;
    openDeckId = n?.d && !n.note ? n.id : null;
    board();
    if (openDeckId) revealDeck();
    if (preview && n?.asset && asset(n.asset) && !asset(n.asset).missing)
      previewAsset(n.asset);
  } else if (moved && n) {
    p.sel = n.id;
    for (const el of many(".world .node"))
      el.classList.toggle("selected", el.dataset.node === n.id);
    for (const edge of edgesByKey.values())
      edge.el.classList.toggle("lit", edge.from === n || edge.to === n);
    $(".wires").classList.add("hasFocus");
    showDeck(null);
    inspect();
    studioTools();
  }
  deferViewSave();
}
window.addEventListener("pointerdown", pointerStart, true);
window.addEventListener("pointermove", pointerMove, true);
for (const ev of ["pointerup", "pointercancel", "blur"])
  window.addEventListener(ev, pointerEnd, true);
window.addEventListener("keydown", (e) => {
  if (
    e.code === "Space" &&
    state &&
    canvas() &&
    !modal.open &&
    !e.target.closest("textarea,input,select,[contenteditable]")
  ) {
    spaceDown = true;
    e.preventDefault();
  }
});
window.addEventListener("keyup", (e) => {
  if (e.code === "Space") spaceDown = false;
});
window.addEventListener("blur", () => (spaceDown = false));
document.addEventListener(
  "wheel",
  (e) => {
    const b = e.target.closest(".plane");
    if (!b || drag || e.target.closest("textarea,#suggest")) return;
    e.preventDefault();
    const r = b.getBoundingClientRect();
    zoom(
      Math.exp(
        -Math.max(-160, Math.min(160, e.deltaY * (e.deltaMode ? 16 : 1))) *
          0.0015,
      ),
      e.clientX - r.left,
      e.clientY - r.top,
    );
  },
  { passive: false },
);

let inlinePlayer;
function stopInline() {
  if (!inlinePlayer) return;
  const { player, box, observer } = inlinePlayer;
  inlinePlayer = null;
  observer.disconnect();
  box.removeEventListener("pointerleave", stopInline);
  player.pause();
  player.removeAttribute("src");
  player.load();
  player.remove();
  box.classList.remove("playing");
}
function playInline(tag) {
  const box = tag.closest(".picture,.sPic,.stillView"),
    key = tag.previousElementSibling?.dataset.file;
  if (!box || !key || asset(key)?.type !== "video") return false;
  stopInline();
  const player = document.createElement("video");
  player.className = "cinePlayer";
  player.controls = true;
  player.playsInline = true;
  player.muted = true;
  const observer = new MutationObserver(() => {
    if (!player.isConnected) stopInline();
  });
  inlinePlayer = { box, player, observer };
  box.classList.add("playing");
  box.append(player);
  observer.observe(box.closest(".world,#modal,#view") || document.body, {
    childList: true,
    subtree: true,
  });
  box.addEventListener("pointerleave", stopInline);
  player.addEventListener("ended", stopInline, { once: true });
  player.addEventListener(
    "error",
    () => {
      if (inlinePlayer?.player === player) stopInline();
    },
    { once: true },
  );
  player.src = local(key);
  player.play().catch(() => {
    if (inlinePlayer?.player === player) stopInline();
  });
  return true;
}
window.addEventListener(
  "click",
  (e) => {
    if (e.target.matches(".cinePlayer")) {
      e.stopImmediatePropagation();
      return;
    }
    if (e.target.matches(".playTag") && playInline(e.target)) {
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  },
  true,
);
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") stopInline();
  if (e.key === "Enter" && e.target.matches(".playTag")) {
    e.preventDefault();
    playInline(e.target);
  }
});
actions150.relocateCover = async (k) => {
  const result = await api("relocateCover", k);
  if (!result) return;
  db = result;
  indexCache = null;
  close();
  for (const el of many(".world .node"))
    if (el.querySelector(".offline")) el.signature = null;
  render();
  toast("已按原文件校验并恢复引用");
};
