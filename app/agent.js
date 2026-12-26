// A single renderer owns live drafts. Only the desktop can confirm paid submission.
const kindsAI = {
  character_turnaround: "人物 / 三视图",
  scene: "场景",
  prop: "道具 / 商品",
  voice: "声音",
  reference_video: "参考视频",
  image: "参考图",
  result: "成品",
};
const auditCache = new Map();
function revision(p) {
  const { revision: rev, plan, sel, x, y, z, ...body } = p;
  const signature = JSON.stringify(body);
  if (!rev || (auditCache.has(p.id) && auditCache.get(p.id) !== signature))
    p.revision = uid();
  auditCache.set(p.id, signature);
  return p.revision;
}
function need(ok, message, code = "MISSING_DEPENDENCY") {
  if (!ok) throw Object.assign(Error(message), { code });
}
const keyAI = (x) => {
  need(typeof x === "string" && /^[\w.-]{1,96}$/.test(x), "ID 无效");
  return x;
};
const strAI = (x) => String(x ?? "").slice(0, 180);
const shotId = (n) => n.shotId || n.id;
const shotsOf = (p) =>
  p.nodes.filter((n) => n.d && !n.note).sort((a, b) => a.order - b.order);
const findShot = (p, id) => shotsOf(p).find((n) => shotId(n) === id);
const resources = (p) => p.resources || [];
const recordAI = (p, r) =>
  resources(p).find(
    (a) => a.asset_id === r.asset_id && a.version_id === r.version_id,
  );
function registerAI(p, f, a = {}, place = true) {
  need(f && !f.trash && !f.missing, "原件不可用");
  const category =
    a.category ||
    { video: "reference_video", audio: "voice", image: "image" }[f.type];
  need(
    (category === "result" &&
      !place &&
      (db.tasks.some((t) => t.project === p.id && t.result === f.id) ||
        resources(p).some(
          (x) =>
            x.category === "result" &&
            x.asset_id === a.asset_id &&
            x.kind === f.type,
        ))) ||
      (Object.hasOwn(kindsAI, category) &&
        category !== "result" &&
        ({ voice: "audio", reference_video: "video" }[category] || "image") ===
          f.type),
    "类别与媒体类型不符",
  );
  const row = {
    asset_id: keyAI(a.asset_id || f.id),
    version_id: keyAI(a.version_id || "v1"),
    file: f.id,
    kind: f.type,
    hash: f.hash,
    category,
    role_name: strAI(a.role_name || f.name),
    view_role: strAI(a.view_role),
    alias: strAI(a.alias),
    description: strAI(a.description),
    purpose: strAI(a.purpose),
    tags: strAI(a.tags),
    approval_status: "pending",
  };
  const prev = recordAI(p, row);
  if (prev) {
    need(prev.file === row.file, "重复版本，请使用新的 version_id");
    return prev;
  }
  (p.resources ??= []).push(row);
  if (place && !p.nodes.some((n) => n.asset === f.id))
    p.nodes.push({
      id: uid(),
      x: 0,
      y: p.nodes.filter((n) => n.asset).length * 355,
      asset: f.id,
    });
  return row;
}
function wireRefs(p, n, strict = false) {
  const refs = n.bindingsAI || [],
    ids = [],
    aliases = {},
    roles = [];
  for (const [i, r] of refs.entries()) {
    const row = recordAI(p, r);
    need(row && r.order === i + 1, "缺少资产版本或引用顺序不连续");
    const f = asset(row.file);
    need(
      f && !f.trash && !f.missing && (!row.hash || f.hash === row.hash),
      "原始素材已变化",
    );
    need(
      !strict || row.approval_status === "approved",
      "请用 asset_approve 审核项目资产 " +
        row.role_name +
        " · " +
        row.asset_id +
        " / " +
        row.version_id,
    );
    need(!ids.includes(row.file), "同一原件重复引用");
    ids.push(row.file);
    roles.push(r.role);
    const alias = r.alias || row.alias;
    if (alias) aliases[row.file] = strAI(alias);
  }
  if (n.dep) {
    const prev = findShot(p, n.dep.shot_id);
    need(prev && prev.order < n.order, "上一镜头无效");
    const t = task(prev.adopt);
    if (strict) {
      need(
        t?.result && t.node === prev.id && t.project === p.id && !prev.stale,
        "上一段尚未审核或需复核",
      );
      need(n.dep.result_version_id === t.id, "请在画布绑定已采用的前段版本");
      ids.push(t.result);
      roles.push(n.dep.required_role);
    } else if (t?.result && t.id === n.dep.result_version_id) {
      ids.push(t.result);
      roles.push(n.dep.required_role);
    }
  }
  for (const src of flowInputs(p, n)) {
    const t = flowSource(p, src);
    if (t && !ids.includes(t.result)) {
      ids.push(t.result);
      roles.push(
        References.role(n.d.mode, asset(t.result).type, ids.length - 1),
      );
    }
  }
  const expected = References.list({ ...n.d, refs: ids }, asset);
  need(
    expected.every((e, i) => e.role === roles[i]),
    "模式与引用角色不匹配",
    "UNSUPPORTED_MODEL",
  );
  if (strict) {
    need(
      JSON.stringify(ids) === JSON.stringify(n.d.refs),
      "引用已变更，请重新绑定",
      "REVISION_CONFLICT",
    );
    need(!n.stale, "请重新核对上游依赖");
  } else Object.assign(n.d, { refs: ids, aliases, bindings: [] });
}
function gateAI(p, n) {
  if (n?.managed) wireRefs(p, n, true);
  flowCheck(p, n);
  if (!n?.managed) return;
  const earlier = shotsOf(p).filter(
    (o) => o.managed && o.d.type === "video" && o.order < n.order,
  );
  need(
    earlier.every((o) => o.adopt && task(o.adopt)?.result && !o.stale),
    "请先审核并采用前段成品",
  );
  need(
    !db.tasks.some(
      (t) =>
        t.node === n.id &&
        t.project === p.id &&
        [
          "待核对",
          "排队中",
          "准备素材",
          "准备提交",
          "正在提交",
          "生成中",
          "下载中",
          "待查询",
          "下载中断",
        ].includes(t.status),
    ),
    "请先处理原任务",
    "SUBMIT_UNKNOWN",
  );
  need(
    db.models[n.d.type].includes(n.d.model),
    "请选择已启用模型",
    "UNSUPPORTED_MODEL",
  );
}
function invalidateAI(p, n) {
  for (const next of shotsOf(p))
    if (
      next.dep?.shot_id === shotId(n) &&
      next.dep.result_version_id &&
      next.dep.result_version_id !== n.adopt
    ) {
      next.stale = true;
      next.previousAdopt = next.adopt;
      next.adopt = null;
      invalidateAI(p, next);
    }
}
function editAI(p, n, a) {
  // Draft edits preserve the manually adopted version.
  n.managed = true;
  n.original ??= n.d.prompt;
  if (a.name) n.title = strAI(a.name).slice(0, 48);
  if (a.raw_prompt != null) {
    need(typeof a.raw_prompt === "string", "提示词无效");
    n.d.prompt = a.raw_prompt;
    n.d.bindings = [];
  }
  if (a.params) {
    const v = a.params;
    need(!v.type || ["image", "video"].includes(v.type), "类型错误");
    if (v.type && v.type !== n.d.type)
      n.d = { ...draft(v.type), prompt: n.d.prompt };
    for (const k of [
      "model",
      "shape",
      "ratio",
      "resolution",
      "seconds",
      "audio",
      "mode",
      "imageSize",
    ])
      if (k in v) {
        need(
          typeof v[k] ===
            ({ seconds: "number", audio: "boolean" }[k] || "string"),
          "参数类型错误",
        );
        n.d[k] = v[k];
      }
    need(!n.d.shape || /^(auto|\d{1,2}:\d{1,2})$/.test(n.d.shape), "画幅无效");
  }
  if (a.category && n.d.type === "image") setClassification(n, a);
  if (a.voiceover != null) n.voiceover = String(a.voiceover).slice(0, 3000);
  if (a.refs)
    n.bindingsAI = a.refs
      .map((r) => ({
        asset_id: keyAI(r.asset_id),
        version_id: keyAI(r.version_id),
        order: r.order,
        role: keyAI(r.role),
        alias: strAI(r.alias),
      }))
      .sort((x, y) => x.order - y.order);
  if (a.depends_on !== undefined) {
    const d = a.depends_on;
    n.dep = d
      ? {
          shot_id: keyAI(d.shot_id),
          result_version_id: d.result_version_id
            ? keyAI(d.result_version_id)
            : null,
          required_role: keyAI(d.required_role || "reference_video"),
        }
      : null;
    n.stale = false;
  }
  wireRefs(p, n);
}
function summaryAI(p, n) {
  const jobs = db.tasks.filter((t) => t.project === p.id && t.node === n.id),
    last = jobs.at(-1);
  return {
    shot_id: shotId(n),
    node_id: n.id,
    order: n.order,
    name: shotTitle(n),
    raw_prompt: n.d.prompt,
    original: n.original,
    model: n.d.model,
    type: n.d.type,
    params: {
      ratio: n.d.ratio,
      seconds: n.d.seconds,
      resolution: n.d.resolution,
      shape: n.d.shape,
      audio: n.d.audio,
      mode: n.d.mode,
      imageSize: n.d.imageSize,
    },
    refs: n.bindingsAI || n.d.refs.map((file) => ({ file })),
    actual_files: n.d.refs,
    depends_on: n.dep,
    result_version_id: n.adopt,
    status: n.stale
      ? "stale"
      : n.adopt
        ? "approved"
        : last?.result
          ? "pending_review"
          : last?.status || "draft",
    x: n.x,
    y: n.y,
  };
}
function layoutAI(p) {
  flowSync(p);
  flowLayout(p);
}
function summaryProject(p, jobs) {
  const amounts = {},
    latest = new Map(),
    counts = new Map();
  let total = 0,
    unknown = 0,
    attempts = 0;
  for (const t of jobs) {
    if (t.node) {
      latest.set(t.node, t);
      if (t.result) counts.set(t.node, (counts.get(t.node) || 0) + 1);
    }
    if (!t.remote && !t.result && !t.submitted) continue;
    attempts++;
    const k = t.d.type === "image" ? "image" : t.d.resolution,
      rate = Number(t.d.estimate?.match(/¥([\d.]+)/)?.[1]) / (t.d.count || 1);
    if (!Number.isFinite(rate)) {
      unknown++;
      continue;
    }
    total += rate;
    amounts[k] = (amounts[k] || 0) + rate;
  }
  const rows = inventory(p),
    shots = shotsOf(p),
    uses = new Map();
  for (const n of shots)
    for (const k of new Set(n.d.refs)) uses.set(k, (uses.get(k) || 0) + 1);
  return {
    assets: rows.map((r) => ({
      asset_id: r.asset_id,
      version_id: r.version_id,
      file_id: r.file,
      category: r.category,
      name: r.role_name,
      alias: r.alias,
      reference_count: uses.get(r.file) || 0,
      locked: r.approval_status === "approved",
      missing: !asset(r.file) || !!asset(r.file).missing,
    })),
    shots: shots.map((n) => {
      const t = latest.get(n.id);
      return {
        shot_id: shotId(n),
        node_id: n.id,
        name: shotTitle(n),
        status: n.stale ? "待复核" : t?.status || "草稿",
        versions: counts.get(n.id) || 0,
        version: t?.version,
        adopted: n.adopt || null,
        resolution: n.d.resolution,
        last_resolution: t?.d.resolution,
        error: t?.error || null,
      };
    }),
    cost: {
      currency: "CNY",
      attempts,
      estimated: +total.toFixed(4),
      by_resolution: Object.fromEntries(
        Object.entries(amounts).map(([k, v]) => [k, +v.toFixed(4)]),
      ),
      unpriced: unknown,
    },
  };
}
function canvasOp(p, name, a) {
  const target = findShot(p, a.shot_id);
  let data = {};
  switch (name) {
    case "shot_create_full": {
      const key = keyAI(a.shot_id || uid());
      need(
        !findShot(p, key) &&
          typeof a.raw_prompt === "string" &&
          a.raw_prompt.trim(),
        "分镜编号重复或缺少提示词",
        "INVALID_SHOT",
      );
      const x = a.x ?? 360,
        y = a.y ?? p.serial * 410;
      need(
        Number.isFinite(x) && Number.isFinite(y),
        "无效坐标",
        "INVALID_POSITION",
      );
      const n = {
        id: uid(),
        shotId: key,
        d: draft(),
        order: ++p.serial,
        x,
        y,
        original: a.raw_prompt,
      };
      p.nodes.push(n);
      editAI(p, n, a);
      if (n.d.type === "video")
        need(
          qualities(n.d.model).includes(n.d.resolution) &&
            Number.isInteger(n.d.seconds) &&
            (n.d.seconds === -1 || (n.d.seconds >= 4 && n.d.seconds <= 30)),
          "模型清晰度或时长无效",
          "INVALID_PARAMS",
        );
      return { shot_id: key, node_id: n.id };
    }
    case "shot_clone":
      data = { shot_id: shotId(cloneShot(p, target)) };
      break;
    case "shot_batch_update":
      batchChange(p, a.shot_ids, a.params);
      break;
    case "bind_asset":
    case "shot_update":
      need(
        target && (!target.d.refs.length || target.managed || a.refs),
        "请明确提供完整引用",
      );
      editAI(p, target, a);
      break;
    case "node_move": {
      const node =
        p.nodes.find((x) => x.id === (a.node_id || a.from)) || target;
      need(node && Number.isFinite(a.x) && Number.isFinite(a.y), "坐标无效");
      node.x = a.x;
      node.y = a.y;
      if (Number.isFinite(a.width))
        node.mediaWidth = Math.max(184, Math.min(1200, a.width));
      break;
    }
    case "node_connect":
    case "node_disconnect": {
      const pair = [a.from, a.to].map(
        (id) => p.nodes.find((o) => o.id === id || shotId(o) === id)?.id,
      );
      need(pair.every(Boolean) && pair[0] !== pair[1], "节点无效");
      const [from, to] = pair.map((id) => p.nodes.find((o) => o.id === id));
      if (name === "node_connect") linkFlow(p, from, to);
      else cutFlow(p, from, to);
      break;
    }
    case "canvas_layout":
      layoutAI(p);
      break;

    default:
      need(false, "不支持的画布操作 " + name, "UNKNOWN_COMMAND");
  }
  return data;
}
async function commandAI(name, a) {
  const all = state.projects.filter((p) => p.mode === "canvas" && p.agent);
  const brief = (p) => ({
    name: p.name,
    project_id: p.id,
    revision: revision(p),
  });
  const read = (t) => ({
    task_id: t.id,
    operation_id: t.operation,
    shot_id: shotId(p.nodes.find((n) => n.id === t.node) || { id: t.node }),
    status: t.status,
    error: t.error,
    progress: t.progress,
    result: t.result,
    hash: asset(t.result)?.hash,
  });
  if (name.startsWith("library_")) return readLibrary(name, a);
  if (name === "doctor")
    return {
      version: "1.8.2",
      cos: db.cos,
      models: db.models,
      projects: all.length,
      library_access: libraryAccess,
      asset_review: true,
      paid_generation: "human",
      shot_adoption: "ai",
      continuation: true,
    };
  if (name === "model_list")
    return {
      ...db.models,
      resolutions: Object.fromEntries(
        db.models.video.map((m) => [m, qualities(m)]),
      ),
    };
  if (name === "project_list") return all.map(brief);
  need(!working && !archiveBusy, "工作台正在处理修改", "BUSY");
  if (name === "project_create") {
    const j = project("canvas");
    j.agent = true;
    j.uploadPolicy = db.cos ? "private" : "public";
    j.name = strAI(a.name || "AI 分镜");
    state.projects.unshift(j);
    await save();
    navList();
    return brief(j);
  }
  let p = all.find((p) => p.id === a.project_id);
  need(p, "请在对应画布授权 AI 连接", "ACCESS_DENIED");
  const jobs = db.tasks.filter((t) => t.project === p.id);
  const n = findShot(p, a.shot_id);
  if (name === "project_summary")
    return { ...brief(p), ...summaryProject(p, jobs) };
  if (name === "project_get")
    return {
      ...brief(p),
      upload_policy: p.uploadPolicy,
      script: p.script,
      shots: shotsOf(p).map((n) => summaryAI(p, n)),
      nodes: p.nodes.map(({ id, asset, x, y }) => ({ id, asset, x, y })),
      edges: p.edges,
      assets: inventory(p).map((r) => detailsOf(p, r)),
    };
  if (name === "shot_get") {
    need(n, "未找到分镜");
    return summaryAI(p, n);
  }
  if (["asset_search", "asset_list", "asset_get"].includes(name))
    return inventory(p)
      .map((r) => detailsOf(p, r))
      .filter(
        (r) =>
          (!a.asset_id || r.asset_id === a.asset_id) &&
          (!a.version_id || r.version_id === a.version_id) &&
          (!a.category || r.category === a.category) &&
          JSON.stringify(r)
            .toLowerCase()
            .includes(String(a.query || "").toLowerCase()),
      );
  if (name === "asset_preview") {
    const r = inventory(p).find(
      (x) => x.asset_id === a.asset_id && x.version_id === a.version_id,
    );
    need(
      r && ["image", "video"].includes(r.kind),
      "请选择项目内的图片或视频版本",
    );
    await api("verifyAsset", { file: r.file, hash: r.hash });
    const jpeg = await api("libraryThumbnail", r.file);
    need(p.agent && state.projects.includes(p), "项目授权已变更");
    return { file_id: r.file, mimeType: "image/jpeg", jpeg };
  }
  if (name === "task_list") return jobs.map(read);
  const job = jobs.find((t) =>
    a.task_id
      ? t.id === a.task_id
      : a.operation_id && a.operation_id === t.operation,
  );
  if (["task_status", "download_result"].includes(name)) {
    need(job, "任务不存在");
    if (
      name === "download_result" &&
      ["下载中断", "待查询"].includes(job.status)
    )
      await api("resume", job.id);
    return read(job);
  }
  if (["submit_generation", "review_request", "review_status"].includes(name)) {
    if (job) return read(job);
    const plan = p.plan;
    need(
      plan &&
        plan.operation_id === a.operation_id &&
        plan.revision === revision(p) &&
        plan.expires > Date.now(),
      "计划已过期，请重新预检",
      "REVISION_CONFLICT",
    );
    if (name !== "review_status") {
      need(
        !modal.open && !document.activeElement.matches("textarea,input"),
        "请先完成当前编辑",
        "BUSY",
      );
      state.mode = "canvas";
      state.current.canvas = p.id;
      p.sel = plan.node;
      state.folded = false;
      render();
      fit();
      if (name === "submit_generation") {
        need(!$("#generationReview") && !working, "已在等待确认");
        gateAI(p, selected());
        enforceCost([selected().d], a.max_cost);
        working = true;
        send()
          .catch((e) => toast(e.message))
          .finally(() => {
            working = false;
          });
      } else toast("请核对分镜内容");
    }
    return { ...plan, status: "NEED_APPROVAL" };
  }
  need(
    a.revision === revision(p),
    "画布已变化，请重新读取",
    "REVISION_CONFLICT",
  );
  need(
    !modal.open && !drag && !document.activeElement.matches("textarea,input"),
    "请先完成当前编辑",
    "BUSY",
  );
  const original = p;
  p = structuredClone(p);
  const target = findShot(p, a.shot_id);
  let data = {};
  switch (name) {
    case "shot_delete":
    case "node_delete": {
      const o =
        name === "shot_delete"
          ? target
          : p.nodes.find((o) => o.id === a.node_id);
      need(o, "找不到节点");
      need(!jobs.some((t) => t.node === o.id && flowBusy(t)), "该镜头仍在生成");
      const hit =
        o.adopt ||
        o.previousAdopt ||
        o.origin ||
        flowLinks(p).some((e) => e.includes(o.id)) ||
        shotsOf(p).some(
          (n) =>
            n.d.refs.includes(o.asset) ||
            jobs.some(
              (t) => t.node === o.id && t.result && n.d.refs.includes(t.result),
            ),
        );
      need(
        !hit || a.force === true,
        "已采纳或被引用，需明确 force:true",
        "PROTECTED",
      );
      if (o.asset)
        for (const n of shotsOf(p))
          if (n.d.refs.includes(o.asset)) {
            detachRef(n.d, o.asset);
            if (n.bindingsAI)
              n.bindingsAI = n.bindingsAI
                .filter((b) => recordAI(p, b)?.file !== o.asset)
                .map((b, i) => ({ ...b, order: i + 1 }));
          }
      removeNode(p, o);
      data = { deleted: o.id };
      break;
    }
    case "asset_delete":
    case "cleanup_unadopted": {
      if (name === "asset_delete" && !a.version_id)
        need(
          inventory(original).filter((r) => r.asset_id === a.asset_id)
            .length === 1,
          "请指定唯一的 version_id",
        );
      const row = inventory(original).find(
        (r) =>
          r.asset_id === a.asset_id &&
          (!a.version_id || r.version_id === a.version_id),
      );
      const ids = name === "asset_delete" ? [row?.file] : discardable(original);
      if (name === "asset_delete")
        need(row && asset(row.file), "请指定项目资产");
      for (const k of ids) {
        const hits = usages(k);
        need(
          !state.projects.some(
            (o) =>
              o !== original &&
              (resources(o).some((r) => r.file === k) ||
                o.nodes.some((n) => n.asset === k) ||
                db.tasks.some((t) => t.project === o.id && t.result === k)),
          ) && !hits.some((h) => h.p !== original),
          "跨项目或商品档案引用，请在本机处理",
          "PROTECTED",
        );
        need(
          !hits.length || a.force === true,
          "已采纳或已引用，需 force:true",
          "PROTECTED",
        );
      }
      if (name === "asset_delete" && a.permanent !== true) {
        db = await api("manage", { id: ids[0], trash: true });
        indexCache = null;
        render();
        return { asset_id: a.asset_id, trash: true, ...brief(original) };
      }
      if (ids.length) await eraseFiles(ids);
      return {
        asset_id: a.asset_id,
        deleted: ids,
        ...brief(state.projects.find((x) => x.id === p.id)),
      };
    }
    case "frame_extract": {
      const t = job || jobs.find((t) => target?.adopt === t.id);
      need(
        t?.result && (!target || t.node === target.id),
        "请指定任务或已采纳的分镜",
      );
      data = await extractFrame(
        p,
        p.nodes.find((n) => n.id === t.node),
        t.result,
        a.time ?? "tail",
        a.bind_next === true,
      );
      break;
    }
    case "task_cancel":
      need(job, "找不到任务");
      await api("cancel", job.id);
      return { task_id: job.id, status: "已取消" };
    case "task_retry_failed":
    case "submit_batch": {
      const rows =
        name === "task_retry_failed"
          ? failed(original)
          : a.shot_ids.map((id) => findShot(original, id));
      need(
        rows.length &&
          rows.every(Boolean) &&
          new Set(rows).size === rows.length,
        "没有可提交的镜头或镜头重复",
      );
      enforceCost(
        rows.map((n) => n.d),
        a.max_cost,
      );
      state.mode = "canvas";
      state.current.canvas = p.id;
      render();
      working = true;
      submitMany(original, rows, a.max_cost)
        .catch((e) => toast(e.message))
        .finally(() => (working = false));
      return { status: "NEED_APPROVAL", count: rows.length };
    }
    case "project_export_roughcut": {
      const file = await api("rough", p.id);
      db = await api("info");
      const r = registerAI(
        p,
        asset(file),
        { category: "reference_video" },
        false,
      );
      data = { asset_id: r.asset_id, file_id: file };
      break;
    }
    case "shot_adopt": {
      need(
        target && job && job.node === target.id && job.project === p.id,
        "任务与项目或分镜不匹配",
      );
      need(
        !a.operation_id || job.operation === a.operation_id,
        "任务与操作编号不匹配",
      );
      need(!target.stale, "上游版本已更新，请先复核该分镜");
      need(job.status === "已完成" && job.result, "只可采纳已完成的成片");
      const f = asset(job.result);
      need(
        f && !f.trash && !f.missing && f.type === target.d.type,
        "成片缺失或类型不符",
      );
      await api("verifyAsset", { file: f.id, hash: f.hash });
      need(
        task(job.id)?.result === f.id &&
          asset(f.id)?.hash === f.hash &&
          !asset(f.id)?.trash,
        "成片已改变，请重新核对",
      );
      if (target.adopt !== job.id) {
        target.adopt = job.id;
        invalidateAI(p, target);
      }
      flowSync(p);
      data = {
        shot_id: shotId(target),
        status: "approved",
        result_version_id: target.adopt,
        result: f.id,
      };
      break;
    }
    case "shot_recheck": {
      need(target && target.stale, "当前分镜无需复核");
      const prev = target.dep && findShot(p, target.dep.shot_id);
      if (target.dep) {
        need(
          prev?.adopt && !prev.stale && prev.adopt === a.task_id,
          "请指定上游已采纳的 task_id",
        );
        target.dep.result_version_id = prev.adopt;
      }
      target.stale = false;
      flowSync(p);
      gateAI(p, target);
      data = summaryAI(p, target);
      break;
    }
    case "asset_attach": {
      need(
        libraryAccess === "preview",
        "请在 AI 连接中允许全库预览",
        "ACCESS_DENIED",
      );
      const f = catalog().byId.get(a.file_id)?.f;
      need(f && !f.trash && !f.missing, "素材不可用");
      data = registerAI(p, f, a);
      break;
    }
    case "asset_update": {
      const r = recordAI(p, a);
      need(r, "未找到素材版本");
      for (const key of [
        "role_name",
        "description",
        "purpose",
        "tags",
        "view_role",
      ])
        if (a[key] !== undefined) r[key] = strAI(a[key]);
      need(r.role_name, "素材名称不能为空");
      data = r;
      break;
    }
    case "asset_approve": {
      const rows = a.items ?? [a];
      need(
        Array.isArray(rows) && rows.length && rows.length <= 100,
        "每次审核 1–100 个明确版本",
      );
      const pending = inventory(p),
        approved = [];
      for (const x of rows) {
        const r = pending.find(
          (o) => o.asset_id === x.asset_id && o.version_id === x.version_id,
        );
        need(r, "找不到所选资产版本，请重新读取 asset_list");
        await api("verifyAsset", { file: r.file, hash: r.hash });
        const item = r.unfiled ? registerAI(p, asset(r.file), r, false) : r;
        if (item.approval_status !== "approved")
          Object.assign(item, {
            approval_status: "approved",
            approvedAt: Date.now(),
            approvedBy: "AI",
          });
        approved.push({
          asset_id: item.asset_id,
          version_id: item.version_id,
          approval_status: item.approval_status,
        });
      }
      data = { approved };
      break;
    }
    case "asset_import": {
      const id = await api("inbox", {
        name: a.filename,
        project: p.id,
        category: a.category,
      });
      db = await api("info");
      const f = asset(id),
        match = resources(p).find(
          (r) =>
            r.hash &&
            r.hash === f.hash &&
            r.asset_id === a.asset_id &&
            r.version_id === a.version_id,
        );
      data = match || registerAI(p, f, a);
      break;
    }
    case "shot_import": {
      const rows =
        a.shots ||
        String(a.script || "")
          .split(/\r?\n\s*\r?\n/)
          .filter(Boolean)
          .map((raw_prompt, i) => ({
            shot_id: "S" + (p.serial + i + 1),
            raw_prompt,
          }));
      need(rows.length && rows.length <= 100, "每次导入 1–100 段");
      if (a.script) {
        need(!p.script || p.script === a.script, "已确认剧本不能覆盖");
        p.script = String(a.script);
      }
      for (const row of rows) {
        const id = keyAI(row.shot_id);
        need(!findShot(p, id) && row.raw_prompt, "分镜重复或缺少提示词");
        const o = {
          id: uid(),
          shotId: id,
          d: draft(),
          order: ++p.serial,
          original: row.raw_prompt,
        };
        p.nodes.push(o);
        editAI(p, o, row);
      }
      layoutAI(p);
      break;
    }
    case "plan_prepare": {
      need(target?.managed, "请先通过 shot_update 显式绑定此镜头");
      if (a.category) {
        need(target.d.type === "image", "请指定图片分镜");
        setClassification(target, a);
      }
      gateAI(p, target);
      enforceCost([target.d], a.max_cost);
      const d = structuredClone(target.d);
      if (d.type === "image") {
        d.size = pixels(d);
        d.imageMode = d.refs.length ? "edit" : "text";
      }
      if (d.type === "video" && d.ratio === "auto") {
        const r = await resolveRatio(d);
        d.ratio = r.ratio;
        d.autoRatio = true;
        d.ratioSource = r.source;
      }
      const check = await api("preflight", {
        project: p.id,
        node: target.id,
        d,
      });
      data = p.plan = {
        operation_id: uid(),
        node: target.id,
        shot_id: a.shot_id,
        expires: Date.now() + 600000,
        estimate: estimate(d),
        service: check.service.name,
        route: check.route.kind,
        refs: target.bindingsAI,
        actual_references: References.list(d, asset),
        dependency: target.dep,
        raw_prompt: d.prompt,
        resolved_prompt: check.resolved,
        model: d.model,
        params: { ...summaryAI(p, target).params, ratio: d.ratio },
      };
      break;
    }
    case "batch_ops": {
      need(
        Array.isArray(a.ops) && a.ops.length > 0 && a.ops.length <= 100,
        "每批 1–100 个操作",
        "INVALID_BATCH",
      );
      const results = [];
      for (const [i, op] of a.ops.entries()) {
        try {
          need(
            op &&
              typeof op.name === "string" &&
              op.args &&
              typeof op.args === "object" &&
              !Array.isArray(op.args) &&
              !("project_id" in op.args),
            "请提供 name、args，项目编号只放外层",
            "INVALID_BATCH",
          );
          results.push(canvasOp(p, op.name, op.args));
        } catch (e) {
          throw Object.assign(
            Error("第 " + (i + 1) + " 步失败，整批未提交 · " + e.message),
            { code: e.code || "BATCH_FAILED" },
          );
        }
      }
      data = { count: results.length, results };
      break;
    }
    default:
      data = canvasOp(p, name, a);
  }
  need(
    revision(original) === a.revision &&
      state.projects.includes(original) &&
      !working &&
      !modal.open,
    "画布发生变化",
    "REVISION_CONFLICT",
  );
  flowSync(p);
  if (name !== "plan_prepare") delete p.plan;
  const current = P() === original;
  const index = state.projects.indexOf(original);
  state.projects[index] = p;
  if (p.plan) p.plan.revision = revision(p);
  try {
    await save();
  } catch (e) {
    state.projects[index] = original;
    throw e;
  }
  if (current) {
    if ($(".world")) board();
    else render();
    if (["shot_import", "canvas_layout"].includes(name)) fit(false);
  }
  return { ...data, ...brief(p) };
}

studio.commands(async ({ name, args }) => {
  try {
    const data = await commandAI(name, args);
    return {
      ok: true,
      code: data?.status === "NEED_APPROVAL" ? "NEED_APPROVAL" : "OK",
      data,
      retryable: false,
    };
  } catch (e) {
    return {
      ok: false,
      code: e.code || "CHECK_FAILED",
      message: e.message,
      retryable: e.code === "BUSY",
    };
  }
});
function panelAI(n) {
  if (!n?.d || n.note || (!P().agent && !n.managed && !n.stale)) return "";
  const status = n.stale
    ? "待复核"
    : n.adopt
      ? "已采用"
      : list(n).at(-1)?.result
        ? "待审核"
        : n.dep && !n.dep.result_version_id
          ? "等待前段"
          : "草稿";
  return (
    '<div class="aiLine"><small>' +
    status +
    " · " +
    esc(shotId(n).slice(0, 12)) +
    "</small>" +
    gap +
    btn("sOpen", "项目资产", "folder", "mini") +
    (n.stale ? btn("recheckFlow", "复核上游", "link", "mini") : "") +
    "</div>"
  );
}
async function agentPanel() {
  const c = await api("connection"),
    p = P(),
    n = selected();
  show(
    "画布 · AI 连接",
    `<div class="aiBox">
 <div class="row"><b>本机 CLI / MCP</b>${gap}${btn("toggleAI", c.running ? "关闭连接" : "开启连接", "plug", "soft", c.running ? "disable" : "enable")}</div>
 <details class="flowFolders"><summary>工作目录 · ${esc(c.root.slice(0, 2))} 盘</summary>
 <div class="aiLocation"><div class="row">收件箱与 CLI ${gap}${btn("moveAI", "更换目录", "folder-open", "soft")}</div><code>${esc(c.root)}</code><small>工作台数据 · ${esc(c.profile)}</small>${btn("profileAI", "打开数据位置", "folder", "mini")}</div></details>
 ${c.running ? '<div class="row wrap">' + btn("shareAI", p.agent ? "取消本画布授权" : "授权本画布", "shield", "soft") + btn("folderAI", "收件箱", "folder", "plain") + btn("copyAI", "复制 MCP", "copy", "plain") + "</div>" + libraryPanel() + '<details class="flowFolders"><summary>连接客户端</summary><div class="row wrap">' + ["Codex", "Antigravity", "Claude Code"].map((k) => btn("installAI", k, "plus", "mini", k)).join("") + "</div></details>" : ""}
 <small>授权画布允许 AI 预览与审核素材、编排分镜和预检。AI 可采纳成片并续段。每次付费生成仍由你确认。关闭窗口后连接仍在后台运行。</small>
 </div>`,
  );
}
Object.assign(actions150, {
  ai: agentPanel,
  async toggleAI(action) {
    libraryAccess = "off";
    await api("connection", { action });
    await agentPanel();
  },
  async profileAI() {
    await api("connection", { action: "profile" });
  },
  async moveAI() {
    const c = await api("connection");
    if (
      !(await askStudio(
        "更换收件箱与 CLI 目录？",
        (c.running ? "将先关闭连接并撤销本次全库权限。" : "") +
          "请选择非 C 盘的私人文件夹。复制收件箱媒体并保留旧文件，项目数据库保持原位。",
        "选择文件夹",
      ))
    )
      return;
    if (c.running) {
      libraryAccess = "off";
      await api("connection", { action: "disable" });
    }
    try {
      const out = await api("connection", { action: "relocate" });
      if (!out.moved && c.running)
        await api("connection", { action: "enable" });
    } finally {
      await agentPanel();
    }
  },
  async folderAI() {
    await api("connection", { action: "folder" });
  },
  async copyAI() {
    await api(
      "copy",
      JSON.stringify(
        { mcpServers: { aistudio: (await api("connection")).spec } },
        null,
        2,
      ),
    );
    toast("配置已复制");
  },
  async installAI(client) {
    if (
      await askStudio(
        "连接 " + client + "？",
        "将备份并写入本机 MCP 配置，重启客户端后生效。",
        "写入配置",
      )
    ) {
      await api("connection", { action: "install", client });
      toast("已写入配置，请重启客户端");
    }
  },
  async shareAI() {
    const p = P();
    p.agent = !p.agent;

    await save();
    render();
    await agentPanel();
  },
  async lockAI(i) {
    const r = P().resources[i];
    if (
      await askStudio(
        "确认锁定这个版本？",
        r.role_name + " · " + r.version_id,
        "审核通过",
      )
    ) {
      r.approval_status = "approved";
      r.approvedAt = Date.now();
      await save();
      await agentPanel();
    }
  },
  addAI() {
    const files = P()
      .nodes.filter((x) => x.asset && asset(x.asset))
      .map((x) => asset(x.asset));
    if (!files.length) return toast("请先在画布添加素材");
    show(
      "登记项目资产",
      '<div class="aiBox"><select id="aiFile">' +
        files
          .map(
            (f) => '<option value="' + f.id + '">' + esc(f.name) + "</option>",
          )
          .join("") +
        '</select><select id="aiCat">' +
        Object.entries(kindsAI)
          .filter(([k]) => k !== "result")
          .map(([k, v]) => '<option value="' + k + '">' + v + "</option>")
          .join("") +
        "</select>" +
        [
          "角色名称 / 别名",
          "资产 ID（英文，可留空）",
          "版本号，默认 v1",
          "视图 / 音色",
          "用途及描述",
          "标签",
        ]
          .map((t) => '<input class="aiMeta" placeholder="' + t + '">')
          .join("") +
        btn("saveAI", "登记", "check", "purple") +
        "</div>",
    );
  },
  async saveAI() {
    const [role_name, asset_id, version_id, view_role, description, tags] =
      many(".aiMeta").map((x) => x.value.trim());
    registerAI(P(), asset($("#aiFile").value), {
      role_name,
      alias: role_name,
      asset_id,
      version_id,
      view_role,
      description,
      tags,
      category: $("#aiCat").value,
    });
    await save();
    board();
    await agentPanel();
  },
  async bindAI(i) {
    const p = P(),
      n = selected(),
      r = p.resources[i],
      old = n.bindingsAI || [];
    need(!n.d.refs.length || n.managed, "请先清除未登记的旧引用，再按顺序绑定");
    const refs = old.some((x) => recordAI(p, x) === r)
      ? old.filter((x) => recordAI(p, x) !== r)
      : [...old, r];
    const tmp = structuredClone(p);
    editAI(tmp, findShot(tmp, shotId(n)), {
      refs: refs.map((x, j) => ({
        ...x,
        order: j + 1,
        role: References.role(n.d.mode, recordAI(p, x).kind, j),
      })),
    });
    Object.assign(p, tmp);
    await save();
    board();
    await agentPanel();
  },
  async previous() {
    const p = structuredClone(P()),
      n = findShot(p, shotId(selected())),
      prev = findShot(p, n.dep.shot_id);
    need(prev?.adopt && !prev.stale, "请先审核并采用前段成品");
    editAI(p, n, { depends_on: { ...n.dep, result_version_id: prev.adopt } });
    Object.assign(P(), p);
    board();
    await save();
  },
});

actions150.directoryAI = function (kind) {
  const k = serviceById(serviceId).keys[kind],
    video = kind === "video";
  show(
    "模型目录 · " + names[kind],
    `<div class="aiBox">
 <div class="row"><input id="findModel" placeholder="搜索 ID 或别名"><select id="categoryModel"><option value="">全部发现</option><option>图片</option><option>视频</option><option>音频</option><option>未知</option><option>已启用</option><option>未启用</option></select>${btn("refreshAI", "刷新目录", "refresh-cw", "mini", kind)}</div>
 <div id="foundAI"></div>
 <div class="row"><input id="profileId" placeholder="输入真实模型 ID"><input id="profileAlias" placeholder="别名"></div>
 <select id="profileProtocol">${video ? '<option value="seedance">Seedance 兼容 /videos</option>' : '<option value="openai">OpenAI Images · Base64</option><option value="gemini">Gemini · generateContent</option><option value="chat">Chat Completions · 内嵌图片</option><option value="async">异步 · /images/tasks/{id}</option>'}</select>
 ${video ? "仅适用于与现有视频参数和限制一致的站点" : '<div class="row"><input placeholder="已确认档位，例 1K,2K" id="profileSizes"><label>参考图上限 <input id="profileMax" type="number" value="0" min="0" max="16"></label></div>'}
 <small>分类仅作提示。请按供应商文档确认接口、参数、返回格式。保存不会生成作品。取消启用可隐藏该模型。</small>
 <div class="row"><label><input id="profileOn" type="checkbox">已人工核对协议并启用</label><label><input id="profileFirst" type="checkbox">首选</label>${gap}${btn("saveProfile", "保存配置", "check", "purple", kind)}</div></div>`,
    true,
  );
  const rows = [
    ...new Set([...k.directory, ...k.models, ...Object.keys(k.profiles)]),
  ];
  function refresh() {
    const box = $("#foundAI");
    box.replaceChildren();
    for (const id of rows) {
      const profile = k.profiles[id],
        on = k.models.includes(id),
        cat = profile
          ? names[kind]
          : /image|banana|flux|sdxl/i.test(id)
            ? "图片"
            : /video|veo|seedance|sora/i.test(id)
              ? "视频"
              : /audio|tts/i.test(id)
                ? "音频"
                : "未知";
      if (
        ![cat, on ? "已启用" : "未启用", ""].includes(
          $("#categoryModel").value,
        ) ||
        !(id + " " + (profile?.alias || ""))
          .toLowerCase()
          .includes($("#findModel").value.toLowerCase())
      )
        continue;
      const b = document.createElement("button");
      b.className = "plain";
      b.textContent =
        (on ? "✓ " : "") +
        cat +
        " · " +
        id +
        (profile?.alias ? " · " + profile.alias : "");
      b.onclick = () => {
        $("#profileId").value = id;
        populate();
      };
      box.append(b);
    }
  }
  function populate() {
    const id = $("#profileId").value,
      p = k.profiles[id];
    $("#profileAlias").value = p?.alias || "";
    $("#profileOn").checked = false;
    $("#profileFirst").checked = false;
    $("#profileProtocol").value =
      p?.protocol || (video ? "seedance" : "openai");
    if (!video) {
      $("#profileSizes").value = p?.sizes.join(",") || "";
      $("#profileMax").value = p?.max || 0;
    }
  }
  $("#profileId").oninput = populate;
  $("#findModel").oninput = refresh;
  $("#categoryModel").onchange = refresh;
  refresh();
};
actions150.refreshAI = (kind, el) =>
  updateService({ site: serviceId, kind, action: "verify", custom: "" }, el);
actions150.saveProfile = async (kind, el) => {
  const profile = {
    id: $("#profileId").value.trim(),
    alias: $("#profileAlias").value,
    protocol: $("#profileProtocol").value,
    sizes: $("#profileSizes")?.value,
    max: $("#profileMax")?.value,
    confirmed: $("#profileOn").checked,
    first: $("#profileFirst").checked,
  };
  await updateService(
    { site: serviceId, kind, action: "profile", profile },
    el,
  );
};
