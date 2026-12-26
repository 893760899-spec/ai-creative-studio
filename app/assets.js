// Project records point to vault IDs. Never infer approval from a shared file.
const projectFiles = (p) =>
  catalog().rows.filter((x) => x.used.has(p.id) && !x.f.trash);
function shelfIndex(p) {
  const map = new Map();
  for (const r of inventory(p)) {
    if (!map.has(r.file)) map.set(r.file, []);
    map.get(r.file).push(r);
  }
  return map;
}
function inventory(p) {
  const known = resources(p),
    files = new Set(known.map((a) => a.file));
  return [
    ...known,
    ...projectFiles(p)
      .filter((x) => !files.has(x.f.id))
      .map(({ f, source }) => ({
        asset_id: f.id,
        version_id: "v1",
        file: f.id,
        kind: f.type,
        hash: f.hash,
        role_name: f.name,
        category: source === "generated" ? "result" : defaultKind(f),
        approval_status: "pending",
        unfiled: true,
      })),
  ];
}
function defaultKind(f) {
  return { video: "reference_video", audio: "voice", image: "image" }[f.type];
}
function usesOf(p, r) {
  return shotsOf(p).filter((n) =>
    n.managed
      ? (r.category === "result" && n.feed?.includes(r.file)) ||
        n.bindingsAI?.some((b) => recordAI(p, b) === r)
      : n.d.refs.includes(r.file),
  );
}
function detailsOf(p, r) {
  return {
    ...r,
    shot_ids: usesOf(p, r).map(shotId),
    available:
      !!asset(r.file) && !asset(r.file).trash && !asset(r.file).missing,
  };
}
let shelf;
const opt = (k, v, a) =>
  `<option value="${esc(k)}" ${k === a ? "selected" : ""}>${esc(v)}</option>`;
function openShelf(p = P()) {
  shelf = {
    p,
    cat: "",
    q: "",
    source: "",
    picked: [],
    queue: [],
    filter: "",
    limit: 48,
  };
  paintShelf();
}
function paintShelf() {
  const s = shelf,
    p = s.p,
    here = p === P(),
    shot = here && canvas() && selected()?.d && !selected().note && selected();
  need(state.projects.includes(p), "项目已变化，请重开素材库");
  const rows = inventory(p);
  s.picked = s.picked
    .map((a) =>
      rows.find(
        (b) => a.asset_id === b.asset_id && a.version_id === b.version_id,
      ),
    )
    .filter(Boolean);
  s.rows = rows;
  const projects = state.projects
    .map((o) =>
      opt(o.id, (o.mode === "canvas" ? "画布 · " : "对话 · ") + o.name, p.id),
    )
    .join("");
  const categories = { "": "全部资产", ...kindsAI };
  show(
    "素材库",
    `<section class="shelf"><div class="row"><select id="sProject">${projects}</select>${gap}${btn("sSource", "从其他来源引用", "folder-input", "soft")}${btn("sLocal", "本地导入", "plus", "purple")}</div>
 <div class="sBody"><div class="sCats">${Object.entries(categories)
   .map(([k, v]) =>
     btn(
       "sCat",
       v + "  " + rows.filter((r) => !k || r.category === k).length,
       {
         "": "layout-grid",
         image: "image",
         prop: "package",
         scene: "mountain",
         voice: "mic",
         character_turnaround: "user",
         result: "film",
         reference_video: "video",
       }[k],
       k === s.cat ? "soft" : "plain",
       k,
     ),
   )
   .join("")}<hr>${btn("sPublic", "全部文件管理", "folders", "plain")}</div>
 <div class="sMain"><div class="row"><input id="sQuery" placeholder="搜索角色、标签、用途或资产 ID" value="${esc(s.q)}"><select id="sFilter">${["", "待登记", "待审核", "已锁定"].map((x) => opt(x, x || "全部状态", s.filter)).join("")}</select></div><div id="sGrid"></div></div></div>
 <div class="row"><small>${shot ? "当前分镜 · " + esc(shot.title || shot.order) : here ? "选择素材后添加到" + (canvas() ? "画布" : "对话") : "切回当前项目可引用到分镜"}</small>${gap}${wb("sZero", s.onlyZero ? "显示全部" : "仅看 0 镜") + wb("sDestroy", "永久删除所选") + btn("sClear", "清空选择", "", "plain")}${here ? btn("sApply", shot ? "引用到当前分镜" : "添加所选", "check", "purple") : ""}</div></section>`,
    true,
  );
  $("#sProject").onchange = (e) =>
    openShelf(state.projects.find((o) => o.id === e.target.value));
  $("#sQuery").oninput = (e) => {
    s.q = e.target.value;
    s.limit = 48;
    sGrid();
  };
  $("#sFilter").onchange = (e) => {
    s.filter = e.target.value;
    sGrid();
  };
  sGrid();
}
function sStatus(r) {
  return r.unfiled
    ? "待登记"
    : r.approval_status === "approved"
      ? r.approvedBy === "AI"
        ? "AI 已审核"
        : "已锁定"
      : "待审核";
}
function sGrid() {
  const s = shelf,
    grid = $("#sGrid");
  const list = s.rows
    .map((r, i) => ({ r, i }))
    .filter(
      ({ r }) =>
        (!s.cat || r.category === s.cat) &&
        (!s.filter || sStatus(r) === s.filter) &&
        Catalog.norm(
          [
            r.role_name,
            r.tags,
            r.description,
            r.purpose,
            r.asset_id,
            r.view_role,
            asset(r.file)?.name,
          ].join(" "),
        ).includes(Catalog.norm(s.q)),
    );
  const counts = new Map(
    list.map(({ r }) => [r.file, usages(r.file).filter((h) => h.n).length]),
  );
  grid.innerHTML =
    list
      .filter(({ r }) => !s.onlyZero || !counts.get(r.file))
      .sort((a, b) => counts.get(a.r.file) - counts.get(b.r.file))
      .slice(0, s.limit)
      .map(({ r, i }) => {
        const ix = s.picked.indexOf(r),
          f = asset(r.file),
          bound =
            s.p === P() &&
            canvas() &&
            selected()?.bindingsAI?.some((b) => recordAI(s.p, b) === r);
        return `<article class="sTile ${ix >= 0 ? "sOn" : ""}"><button class="sPic" data-act="sPick" data-id="${i}">${f && !f.trash ? thumb(f.id) : "原件不可用"}${ix >= 0 ? "<b>" + (ix + 1) + "</b>" : ""}</button><div class="row"><strong class="clip" title="${esc(r.role_name)}">${esc(r.role_name)}</strong>${gap}${sq("eraseOne", "trash", r.file, "永久删除") + sq("sEdit", "pencil", i, "详情与版本")}</div><small class="clip ${r.unfiled ? "sMissing" : r.approval_status === "approved" ? "sLocked" : ""}">${esc([bound ? "已引用" : r.view_role || kindsAI[r.category], r.version_id, sStatus(r)].join(" · "))}</small><div class="row">${btn("sEdit", "详情 · " + usesOf(s.p, r).length + " 镜", "", "mini", i)}${gap}${r.unfiled ? btn("sEdit", "登记", "", "mini", i) : sStatus(r) === "待审核" ? btn("sLock", "审核", "", "soft mini", i) : btn("sVersion", "新版本", "", "mini", i)}</div></article>`;
      })
      .join("") ||
    '<p class="hint">暂无匹配资产。可本地导入或从其他来源引用。</p>';
  if (list.length > s.limit)
    grid.innerHTML += btn("sMore", "加载更多", "", "soft");
  const b = $("[data-act=sApply]");
  if (b) {
    b.disabled = !s.picked.length;
    b.textContent = b.textContent.split(" (")[0] + " (" + s.picked.length + ")";
  }
  icons();
}
function sForm(r, extra = false) {
  const f = asset(r.file),
    p = shelf.p,
    locked = r.approval_status === "approved" && !extra;
  need(f && !f.trash && !f.missing, "原件不可用");
  const fields = {
    role_name: "角色名称",
    purpose: "用途",
    tags: "标签",
    description: "描述",
  };
  const links = usesOf(p, r);
  shelf.form = { r, extra };
  show(
    extra ? "登记新版本" : r.unfiled ? "登记项目资产" : "资产详情",
    `<div class="sForm"><div class="sView">${stillView(f.id)}</div>
 <small>${esc(f.name)} · ${esc(r.asset_id)} · ${esc(r.version_id)} · ${sStatus(r)}</small>
 <fieldset ${locked ? "disabled" : ""}><label>分类<select id="sfCat">${Object.entries(
   kindsAI,
 )
   .filter(
     ([k]) =>
       k === defaultKind(f) ||
       (f.type === "image" &&
         ["prop", "scene", "character_turnaround"].includes(k)) ||
       (k === "result" && r.category === "result"),
   )
   .map(([k, v]) => opt(k, v, r.category))
   .join("")}</select></label>
 <label>视图<select id="sfView">${Array.from(
   new Set(["", "正面", "侧面", "背面", "三视图", r.view_role || ""]),
 )
   .map((k) => opt(k, k || "未指定", r.view_role))
   .join("")}</select></label>
 ${Object.entries(fields)
   .map(
     ([k, v]) =>
       `<label>${v}<input id="sf${k}" maxlength="180" value="${esc(r[k])}"></label>`,
   )
   .join("")}</fieldset>
 <small>引用分镜 · ${links.map((n) => (p === P() ? btn("sLocate", n.title || "镜头 " + n.order, "locate", "mini", n.id) : esc(n.title || shotId(n)))).join(" ") || "暂无"}</small>
 <div class="row">${btn("sBack", "返回", "", "plain")}${gap}${!r.unfiled && !extra ? btn("sRole", "另设角色", "copy", "soft") : ""}${!r.unfiled && !extra ? btn("sVersion", "新版本", "plus", "soft", shelf.rows.indexOf(r)) : ""}${locked ? "" : btn("sSave", "确认并保存", "check", "purple")}</div></div>`,
  );
}
function stageFiles(ids) {
  shelf.queue = ids.map((k) => ({
    file: k,
    role_name: asset(k).name,
    category: defaultKind(asset(k)),
    asset_id: uid(),
    version_id: "v1",
    unfiled: true,
  }));
  if (ids.length) sForm(shelf.queue.shift());
}
function shelfSource(source = "") {
  const p = shelf.p;
  const opts = state.projects
    .filter((o) => o !== p)
    .map((o) => opt(o.id, o.name, source))
    .join("");
  const origin = state.projects.find((o) => o.id === source);
  const rows = origin
    ? projectFiles(origin)
    : catalog().rows.filter((x) => !x.used.size && !x.f.trash);
  show(
    "从其他来源引用",
    `<div class="sForm"><select id="sFrom">${opt("", "公共素材 · 未归属文件", source) + opts}</select><small>只登记所选原件，项目内单独审核，原始文件保持不变。</small><div class="sList">${rows.map((x) => `<label class="row"><input type="checkbox" value="${esc(x.f.id)}"><span class="aiThumb">${thumb(x.f.id)}</span>${esc(x.f.name)}</label>`).join("") || "暂无可用素材"}</div><div class="row">${btn("sBack", "返回", "", "plain")}${gap}${btn("sTake", "登记所选", "plus", "purple")}</div></div>`,
  );
  $("#sFrom").onchange = (e) => shelfSource(e.target.value);
}

function shelfBind(p, n, rows) {
  const tmp = structuredClone(p),
    node = findShot(tmp, shotId(n));
  const refs = [...(n.bindingsAI || [])];
  if (n.managed)
    need(
      n.d.refs
        .filter((k) => !n.feed?.includes(k))
        .every(
          (k) =>
            refs.some((x) => recordAI(p, x)?.file === k) ||
            (n.dep && task(n.dep.result_version_id)?.result === k),
        ),
      "请先移除未登记的参考，再通过素材库绑定",
    );
  if (!n.managed)
    for (const k of n.d.refs) {
      const matches = resources(p).filter((x) => x.file === k);
      need(
        matches.length === 1,
        "现有参考未登记或存在多个身份，请先登记或移除后重新选择",
      );
      if (!rows.includes(matches[0]))
        refs.push({ ...matches[0], alias: n.d.aliases?.[k] });
    }
  for (const r of rows) {
    need(!r.unfiled && recordAI(p, r) === r, "请先登记所选素材");
    const i = refs.findIndex((x) => recordAI(p, x) === r);
    if (i >= 0) {
      need(!n.d.pins?.includes(r.file), "请先解锁固定参考");
      detachRef(node.d, r.file);
      refs.splice(i, 1);
    } else refs.push(r);
  }
  const mode = n.d.type === "video" ? n.d.mode : "reference";
  need(mode !== "frames" || refs.length <= 2, "首尾帧最多两张");
  need(n.d.type !== "image" || refs.length <= 16, "参考图最多 16 张");
  const ordered = refs.map((x, i) => {
    const r = recordAI(p, x);
    need(r, "缺少已绑定版本");
    need(
      r.kind === "image" || (n.d.type === "video" && mode !== "frames"),
      "模式不支持所选素材",
    );
    return { ...x, role: References.role(mode, r.kind, i), order: i + 1 };
  });
  if (node.d.type === "image")
    node.d.imageMode = ordered.length ? "edit" : "text";
  editAI(tmp, node, { refs: ordered });
  Object.assign(n, node);
  for (const a of shotsOf(tmp))
    if (a.stale)
      Object.assign(findShot(p, shotId(a)), { stale: true, adopt: a.adopt });
}
Object.assign(actions150, {
  sLocate(id) {
    close();
    P().sel = id;
    board();
    fit();
    save();
  },
  sOpen() {
    openShelf();
  },
  sCat(k) {
    shelf.cat = k;
    shelf.limit = 48;
    paintShelf();
  },
  sMore() {
    shelf.limit += 48;
    sGrid();
  },
  sPublic() {
    library(false);
  },
  sBack() {
    shelf.queue = [];
    paintShelf();
  },
  sSource() {
    shelfSource();
  },
  sTake() {
    stageFiles(
      Array.from(
        modal.querySelectorAll(".sList input:checked"),
        (x) => x.value,
      ),
    );
  },
  async sLocal() {
    const ids = await api("pick");
    db = await api("info");
    checkImport(ids);
    stageFiles(ids);
  },
  sEdit(i) {
    sForm(shelf.rows[i]);
  },
  sRole() {
    sForm({
      ...shelf.form.r,
      asset_id: uid(),
      version_id: "v1",
      unfiled: true,
      approval_status: "pending",
      role_name: "",
    });
  },
  async sVersion(i) {
    const r = shelf.rows[i],
      ids = await api("pick");
    if (!ids.length) return;
    db = await api("info");
    checkImport(ids);
    need(
      ids.length === 1 && asset(ids[0]).type === r.kind,
      "请选一份同类型素材，已导入文件可从全部文件管理查看",
    );
    let v = 2;
    while (recordAI(shelf.p, { ...r, version_id: "v" + v })) v++;
    sForm(
      {
        ...r,
        file: ids[0],
        version_id: "v" + v,
        approval_status: "pending",
        unfiled: true,
      },
      true,
    );
  },
  async sSave() {
    const {
      p,
      form: { r },
    } = shelf;
    const a = {
      asset_id: r.asset_id,
      version_id: r.version_id,
      category: $("#sfCat").value,
      view_role: $("#sfView").value,
    };
    for (const k of ["role_name", "purpose", "tags", "description"])
      a[k] = $("#sf" + k).value.trim();
    need(a.role_name, "请输入角色名称");
    const f = asset(r.file);
    need(f && !f.trash && !f.missing && f.hash, "无法验证原件，请检查文件");
    if (r.unfiled) {
      need(!recordAI(p, a), "该版本已存在");
      registerAI(p, f, a, false);
    } else {
      need(
        r.approval_status !== "approved" && recordAI(p, r) === r,
        "已锁定，请新建版本",
      );
      Object.assign(r, a);
    }
    const approved = recordAI(p, a);
    if (approved) {
      approved.approval_status = "approved";
      approved.approvedAt = Date.now();
    }
    await save();
    shelf.picked = [];
    shelf.filter = "";
    shelf.cat = "";
    shelf.q = "";
    if (shelf.queue.length) return sForm(shelf.queue.shift());
    paintShelf();
  },
  async sLock(i) {
    const r = shelf.rows[i],
      f = asset(r.file);
    need(
      f && !f.trash && !f.missing && f.hash && r.hash === f.hash,
      "原件校验失败",
    );
    if (
      await askStudio(
        "审核并锁定此版本？",
        r.role_name + " · " + r.version_id + " · " + f.name,
        "确认锁定",
      )
    ) {
      r.approval_status = "approved";
      r.approvedAt = Date.now();
      await save();
      paintShelf();
    }
  },
  sPick(i) {
    const s = shelf,
      r = s.rows[i],
      j = s.picked.indexOf(r);
    if (j >= 0) s.picked.splice(j, 1);
    else s.picked.push(r);
    sGrid();
  },
  sClear() {
    shelf.picked = [];
    sGrid();
  },
  async sApply() {
    const { p, picked } = shelf,
      n = canvas() && selected();
    need(p === P() && picked.length, "请重新选择项目");
    const ids = picked.map((r) => r.file);
    need(
      ids.every((k) => asset(k) && !asset(k).missing && !asset(k).trash),
      "所选原件不可用",
    );
    if (
      !n?.d ||
      n.note ||
      (!p.agent && !n.managed && picked.every((r) => r.unfiled))
    ) {
      close();
      return addRefs(ids);
    }
    const desc = picked
      .map(
        (r) =>
          (n.bindingsAI?.some((b) => recordAI(p, b) === r) ? "取消" : "添加") +
          " " +
          r.role_name +
          " · " +
          r.version_id +
          "（" +
          kindsAI[r.category] +
          "）",
      )
      .join("，");
    if (
      !(await askStudio(
        "更新当前分镜引用？",
        desc +
          "。同时确认所选图片版本。按选择顺序绑定，已采用的镜头需重新审核。",
        "更新引用",
      ))
    )
      return;
    const chosen = picked.map((r) =>
      r.unfiled
        ? registerAI(
            p,
            asset(r.file),
            {
              asset_id: r.asset_id,
              role_name: r.role_name,
              category: r.category,
            },
            false,
          )
        : r,
    );
    shelfBind(p, n, chosen);
    for (const r of chosen)
      if (
        r.kind === "image" &&
        n.d.refs.includes(r.file) &&
        r.approval_status !== "approved"
      ) {
        r.approval_status = "approved";
        r.approvedAt = Date.now();
      }
    for (const k of n.d.refs)
      if (!p.nodes.some((x) => result(x) === k)) addNode(k, undefined, n);
    p.sel = n.id;
    await save();
    close();
    board();
    fit();
  },
});

// Permission lasts until disconnect or process exit. It is never part of a backup.
let libraryAccess = "off";
actions150.libraryAccess = async (mode) => {
  need(["off", "index", "preview"].includes(mode), "授权模式无效");
  if (
    mode !== "off" &&
    !(await askStudio(
      "向已连接的 AI 开放全库？",
      "将允许所有已连接客户端读取所有项目及公共文件的名称、分类、标签与版本。" +
        (mode === "preview"
          ? "还可读取缩略图、跨项目引用到已授权画布。客户端可能发送给外部模型。"
          : "不提供媒体预览。") +
        "不会返回原件路径或密钥。",
      "同意开放",
    ))
  )
    return;
  libraryAccess = mode;
  await agentPanel();
};
function libraryPanel() {
  return (
    '<hr><div class="row wrap"><b>AI 读取素材库</b>' +
    gap +
    [
      ["off", "仅授权项目"],
      ["index", "全库目录"],
      ["preview", "目录与缩略图"],
    ]
      .map(([k, v]) =>
        btn("libraryAccess", v, "", libraryAccess === k ? "soft" : "plain", k),
      )
      .join("") +
    "</div><small>全库权限仅本次连接有效。开启缩略图后，AI 可跨项目引用素材到已授权画布。</small>"
  );
}
async function readLibrary(name, a) {
  need(
    libraryAccess !== "off" && !archiveBusy,
    "请先在 AI 连接中开放全库目录",
    "ACCESS_DENIED",
  );
  const idx = catalog();
  if (name === "library_preview") {
    need(libraryAccess === "preview", "请先开启目录与缩略图", "ACCESS_DENIED");
    const f = idx.byId.get(a.file_id)?.f;
    need(
      f && !f.trash && !f.missing && ["video", "image"].includes(f.type),
      "没有可用的视觉预览",
    );
    const jpeg = await api("libraryThumbnail", f.id);
    need(libraryAccess === "preview", "权限已撤销", "ACCESS_DENIED");
    return { file_id: f.id, mimeType: "image/jpeg", jpeg };
  }
  need(
    ["library_get", "library_list", "library_search"].includes(name),
    "未知操作",
  );
  if (name === "library_get") need(a.file_id, "需要 file_id");
  const entries = new Map();
  for (const p of state.projects)
    for (const r of resources(p)) {
      if (!entries.has(r.file)) entries.set(r.file, []);
      entries.get(r.file).push({
        project_id: p.id,
        asset_id: r.asset_id,
        version_id: r.version_id,
        category: r.category,
        role_name: r.role_name,
        view_role: r.view_role,
        tags: r.tags,
        purpose: r.purpose,
        description: r.description,
        approval_status: r.approval_status,
      });
    }
  const q = Catalog.norm(a.query || ""),
    projects = new Map(state.projects.map((p) => [p.id, p.name]));
  const items = [];
  for (const x of idx.rows) {
    const f = x.f;
    if (
      f.trash ||
      (a.file_id && a.file_id !== f.id) ||
      (a.kind && a.kind !== f.type) ||
      (a.project_id && !x.used.has(a.project_id))
    )
      continue;
    const records = entries.get(f.id) || [];
    const item = {
      file_id: f.id,
      filename: f.name,
      kind: f.type,
      category:
        records[0]?.category ||
        (x.source === "generated" ? "result" : defaultKind(f)),
      source: x.source,
      labels: f.labels || [],
      available: !f.missing,
      projects: [...x.used.keys()].map((id) => ({
        project_id: id,
        name: projects.get(id),
      })),
      records,
      products: x.products.map((p) => ({ name: p.name, sku: p.sku })),
    };
    if (
      a.category &&
      !(records.length
        ? records.some((r) => r.category === a.category)
        : item.category === a.category)
    )
      continue;
    if (
      q &&
      !Catalog.norm(
        [
          f.name,
          ...item.labels,
          ...item.projects.map((p) => p.name),
          ...records.map((r) =>
            [kindsAI[r.category], ...Object.values(r)].join(" "),
          ),
          kindsAI[item.category],
          ...item.products.map((p) => [p.name, p.sku].join(" ")),
        ].join(" "),
      ).includes(q)
    )
      continue;
    items.push(item);
  }
  if (name === "library_get") {
    need(items.length === 1, "文件不存在或已移入回收站");
    return items[0];
  }
  const offset = Math.max(0, parseInt(a.offset) || 0),
    limit = Math.min(100, Math.max(1, parseInt(a.limit) || 30));
  return {
    total: items.length,
    offset,
    next_offset: offset + limit < items.length ? offset + limit : null,
    items: items.slice(offset, offset + limit),
  };
}
