const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  safeStorage,
  nativeImage,
  protocol,
  net,
} = require("electron");
const fs = require("fs"),
  path = require("path"),
  { randomUUID: id } = require("crypto"),
  { pathToFileURL } = require("url");
const api = require("./api"),
  { check } = api;
const { DatabaseSync } = require("node:sqlite");
let root, db, win, assets, tasks, config, services, media;
const vault = require("./vault");
const { validateTemplate } = require("./catalog");
const activeTask = (t) =>
  ["准备素材", "准备提交", "正在提交", "排队中", "生成中", "下载中"].includes(
    t.status,
  );
const refreshConfig = () => {
  config = {};
  for (const k of ["image", "video"]) {
    const a = services.selected(k)?.keys[k];
    if (a) config[k] = a;
  }
};
function runningAt(site, kind) {
  return tasks.some(
    (t) =>
      (t.providerId || "original") === site &&
      (!kind || t.d.type === kind) &&
      (activeTask(t) ||
        ["待查询", "下载中断"].includes(t.status) ||
        busy.has(t.id)),
  );
}
let copying = false,
  editingService = false;
function transact(fields) {
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const [k, v] of Object.entries(fields)) put(k, v);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
function usageSnapshot() {
  return structuredClone({ ui: get("ui", null), assets, tasks });
}
async function transfer(action) {
  check(
    !copying && !busy.size && !tasks.some(activeTask),
    "请等当前生成任务完成后再操作",
  );
  const restoring = action === "restore";
  check(restoring || action === "backup", "请选择备份或恢复");
  copying = true;
  try {
    const pick = await dialog.showOpenDialog(win, {
      title: restoring
        ? "选择带有 manifest.json 的备份文件夹"
        : "选择备份存放位置",
      properties: restoring
        ? ["openDirectory"]
        : ["openDirectory", "createDirectory"],
    });
    if (pick.canceled || !pick.filePaths.length) return;
    const parent = pick.filePaths[0];
    const report = (step, total) => {
      if (step === 1 || step % 10 === 0 || step === total)
        win.webContents.send("transfer", { step, total });
    };
    if (!restoring)
      return await vault.exportFolder(parent, usageSnapshot(), media, report);
    const snap = vault.readSnapshot(parent, mime);
    const choice = await studioMessage(win, {
      message: "恢复这份本机备份？",
      detail:
        snap.ui.projects.length +
        " 个项目  ·  " +
        snap.assets.length +
        " 份素材。仅选择可信备份。已有项目将保留，重名项目另存。不会导入或修改密钥，也不会提交任务。",
      buttons: ["取消", "校验并恢复"],
      defaultId: 0,
      cancelId: 0,
    });
    if (choice.response !== 1) return;
    const restored = await vault.restoreFolder(
      parent,
      snap,
      usageSnapshot(),
      media,
      root,
      transact,
      report,
    );
    tasks = restored.tasks;
    assets = restored.assets;
    pendingReview = null;
    return { projects: snap.ui.projects.length, count: snap.assets.length };
  } finally {
    copying = false;
  }
}
const hosts = require("./hosts");
const enabled = () =>
  hosts.sites.filter((s) =>
    get(
      "providers",
      hosts.sites.map((a) => a.name),
    ).includes(s.name),
  );
const allowed = (f) =>
  enabled().some((s) => s.name === (f.site || "tmpfiles.org"));
function rememberOutputs(pid, base, files) {
  const k = "outputs." + pid;
  const items = files.map((file) => {
    const s = fs.statSync(file);
    return { base, file, time: s.mtimeMs, size: s.size };
  });
  put(k, [...get(k, []), ...items]);
}
const exporting = new Set();
function complete(t) {
  const f = getAsset(t.result),
    dir = get("dirs", {})[f.type];
  f.source = "generated";
  f.lastUsed = Date.now();
  put("assets", assets);
  if (dir && require("./storage").allowed(dir)) {
    try {
      const dest =
        f.type === "video"
          ? path.join(
              projectDir(t.project, "videos", dir),
              path.basename(filename(f)),
            )
          : path.join(dir, "Studio-" + t.id + "." + f.ext);
      if (dest === filename(f)) return update(t, "已完成");
      fs.copyFileSync(filename(f), dest, fs.constants.COPYFILE_EXCL);
      t.saved = dest;
      if (f.type === "video") rememberOutputs(t.project, dir, [dest]);
    } catch {
      t.notice = "自定义目录保存失败，作品仍保存在素材库，可手动下载";
    }
  }
  update(t, "已完成");
}
const controllers = new Map();
const busy = new Set(),
  getAsset = (k) => assets.find((f) => f.id === k);
const get = (k, v) =>
  JSON.parse(
    db.prepare("SELECT data FROM store WHERE name=?").get(k)?.data || "null",
  ) ?? v;
const put = (k, v) =>
  db
    .prepare("INSERT OR REPLACE INTO store VALUES(?,?)")
    .run(k, JSON.stringify(v));
const filename = (f) => media.filename(f);
const notify = () => {
  if (win && !win.isDestroyed()) win.webContents.send("change");
};
const update = (t, status, error = "") => {
  if (t.cancelled && status !== "已取消") return;
  Object.assign(t, {
    status,
    error: status === "准备素材" ? "" : error,
    transferStep: status === "准备素材" ? error : "",
    modified: Date.now(),
  });
  put("tasks", tasks);
  notify();
};
const cloud = () => get("cos", null);
const cloudUpload = (...args) =>
  require("./cos")(
    JSON.parse(safeStorage.decryptString(Buffer.from(cloud(), "base64"))),
    ...args,
  );
const info = () => ({
  options: get("options", {}),
  cos: !!cloud(),
  assets,
  dirs: get("dirs", {}),
  providers: hosts.sites.map((s) => ({
    name: s.name,
    label: hosts.label(s),
    enabled: enabled().includes(s),
  })),
  tasks,
  ...services.publicInfo(),
  base: api.base,
  models: Object.fromEntries(
    ["image", "video"].map((k) => [k, config[k]?.models || []]),
  ),
  configured: Object.keys(config),
  verified: Object.fromEntries(
    Object.keys(config).map((k) => [k, config[k].verified]),
  ),
});
const key = (kind, site) => services.key(kind, site);
const mime = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp4: "video/mp4",
  mov: "video/quicktime",
  wav: "audio/wav",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
};
function safePart(x) {
  return (
    String(x || "")
      .replace(/[^\p{L}\p{N}_ -]/gu, "_")
      .trim()
      .slice(0, 45)
      .trim() || "未命名"
  );
}
function projectDir(pid, kind, base = root) {
  const p = get("ui", {}).projects?.find((x) => x.id === pid);
  check(p && /^[a-f0-9-]{36}$/i.test(pid), "项目不存在");
  const folders = get("projectFolders", {});
  if (!folders[pid]) {
    const name = safePart(p.name);
    let candidate = name + "_" + pid.slice(0, 8);
    if (Object.values(folders).includes(candidate))
      candidate = name.slice(0, 40) + "_" + pid.slice(-8);
    check(
      !Object.values(folders).includes(candidate),
      "项目目录重名，请先更改项目名",
    );
    folders[pid] = candidate;
    put("projectFolders", folders);
  }
  check(/^[\p{L}\p{N}_ -]{1,55}$/u.test(folders[pid]), "项目路径无效");
  const dir = path.join(base, "projects", folders[pid], kind);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function add(name, ext, bytes, project, category, stem) {
  const f = { id: id(), name, ext, type: mime[ext].split("/")[0] };
  if (f.type === "image")
    check(
      !nativeImage.createFromBuffer(bytes).isEmpty() ||
        (ext === "webp" &&
          bytes.length > 20 &&
          bytes.toString("ascii", 0, 4) === "RIFF" &&
          bytes.toString("ascii", 8, 12) === "WEBP"),
      "图片无法读取",
    );
  const ui = get("ui", {});
  project ??= ui.current?.[ui.mode] || "public";
  check(/^(public|[a-f0-9-]{36})$/i.test(project), "项目编号无效");
  category = String(category || f.type)
    .replace(/[^\w\u4e00-\u9fa5-]/g, "_")
    .slice(0, 40);
  f.blob = project + "/" + category + "/" + f.id + "." + ext;
  if (stem && ext === "mp4") {
    const dir = projectDir(project, "videos");
    let file = stem + ".mp4",
      j = 1;
    while (fs.existsSync(path.join(dir, file)))
      file = stem + "_" + ++j + ".mp4";
    f.blob = path
      .relative(root, path.join(dir, file))
      .split(path.sep)
      .join("/");
  }
  f.project = project;
  fs.mkdirSync(path.dirname(filename(f)), { recursive: true });
  media.save(f, bytes);
  assets.unshift(f);
  put("assets", assets);
  return f.id;
}
const channels = require("./channels");
const refs = require("./references");
let pendingReview;
function projectPolicy(project) {
  const s = get("ui", {}),
    p = s.projects?.find((p) => p.id === project);
  check(p, "项目不存在，请重新打开项目");
  if (p.uploadPolicy === "blocked") return "blocked";
  if (p.uploadPolicy === "private") return "private";
  if (p.uploadPolicy === "public") return "public";
  if (p.uploadPolicy === "cosFirst" || cloud()) return "cosFirst";
  return p.uploadPolicy === "public" ? "public" : "unselected";
}
function destination(project, type, hasFiles) {
  if (!hasFiles) return { kind: "text" };
  const policy = projectPolicy(project);
  check(
    policy !== "blocked",
    "本项目禁止上传素材。可移除参考，或在项目栏修改上传方式",
  );
  if (type === "image") return { kind: "direct" };
  if (policy === "cosFirst" && cloud()) {
    const sites = enabled().map(hosts.label);
    return sites.length ? { kind: "cosFirst", sites } : { kind: "private" };
  }
  if (policy === "private") {
    check(cloud(), "本项目仅允许腾讯云 COS。请重新配置 COS，不会转到公开站点");
    return { kind: "private" };
  }
  check(
    policy === "public" || policy === "cosFirst",
    "请先在项目栏选择参考素材的上传方式",
  );
  const sites = enabled();
  check(
    sites.length,
    "未启用临时站点，请到 API 设置中勾选站点或接入腾讯云 COS",
  );
  return { kind: "public", sites: sites.map(hosts.label) };
}
function localStat(f, i, edit) {
  const fail = (msg) => {
    throw Object.assign(Error("第 " + (i + 1) + " 份素材 · " + msg), {
      index: i,
    });
  };
  if (!f) fail("记录不存在，请移除后重新添加");
  if (f.trash) fail("已在回收站，请先恢复或移除");
  let stat;
  try {
    stat = fs.statSync(filename(f));
    fs.accessSync(filename(f), fs.constants.R_OK);
  } catch {
    fail("本地文件缺失或不可读，请重新导入");
  }
  if (!stat.isFile() || !stat.size) fail("文件为空或不可读，请重新导入");
  if (stat.size > (edit ? 50000000 : 100000000))
    fail(edit ? "图生图单张图片不能超过 50 MB" : "单份素材不能超过 100 MB");
  return [stat.size, stat.mtimeMs];
}
function prepare({ project, node, d }) {
  validateTemplate(d);
  channels.validate(d, config[d.type]?.profiles?.[d.model]);
  check(!editingService, "请等待站点设置完成");
  check(
    !sending &&
      !tasks.some(
        (t) =>
          t.project === project &&
          t.node === node &&
          activeTask(t) &&
          t.d.prompt === d.prompt &&
          t.d.resolution === d.resolution,
      ),
    "上一任务正在提交，请稍后再试",
  );
  check(
    config[d.type]?.models.includes(d.model),
    "请先在 API 设置中验证个人密钥",
  );
  check(
    Array.isArray(d.refs) && new Set(d.refs).size === d.refs.length,
    "参考列表重复，请重新选择",
  );
  const count = d.type === "image" ? (d.count ?? 1) : 1;
  check(Number.isInteger(count) && count >= 1 && count <= 4, "请选择 1–4 张");
  const list = d.refs.map(getAsset);
  if (d.type === "video" && d.mode === "frames") {
    const invalid = list.findIndex((f, i) => i >= 2 || f?.type !== "image");
    if (invalid >= 0)
      throw Object.assign(
        Error(
          "第 " +
            (invalid + 1) +
            " 份素材不能用于首尾帧。请保留一张首帧和可选的一张尾帧图片",
        ),
        { index: invalid },
      );
  }
  const edit = d.type === "image" && list.length > 0;
  if (d.type === "image") d.imageMode = edit ? "edit" : "text";
  const stamps = list.map((f, i) => {
    const st = localStat(f, i, edit);
    check(
      !f.trash &&
        !!f.hash &&
        require("crypto")
          .createHash("sha256")
          .update(fs.readFileSync(filename(f)))
          .digest("hex") === f.hash,
      "第 " + (i + 1) + " 份参考文件内容已变更，请重新导入",
    );
    return st;
  });
  if (edit)
    check(
      stamps.reduce((n, s) => n + s[0], 0) < 100000000,
      "图生图参考总大小需小于 100 MB，请减少图片或压缩后再试",
    );
  const manifest = refs.list(d, getAsset);
  check(
    new Set(manifest.map((x) => x.alias)).size === manifest.length,
    "存在同名参考，请先为素材设置不同名称",
  );
  const analysis = refs.scan(d, manifest);
  check(!analysis.issues.length, "请先检查提示词中未匹配的 @ 引用");
  d.resolved = analysis.resolved;
  d.bindings = analysis.tokens;
  api.payload(
    { ...d, prompt: d.resolved },
    list.map((f) => ({ ...f, url: "https://preview.invalid/media" })),
    config[d.type].models,
  );
  const route = destination(project, d.type, list.length);
  const duplicate = tasks.some(
    (t) =>
      t.project === project &&
      t.node === node &&
      t.status === "待核对" &&
      t.d.prompt === d.prompt,
  );
  const review = {
    manifest,
    route,
    duplicate,
    resolved: d.resolved,
    service: services.route(d.type),
  };
  // Retain a fingerprint in memory, never the credential or a signed URL.
  const stamp = require("node:crypto")
    .createHash("sha256")
    .update(
      JSON.stringify([
        project,
        node,
        d,
        review,
        stamps,
        config[d.type]?.verified,
        ["cosFirst", "private"].includes(route.kind) ? cloud() : null,
      ]),
    )
    .digest("hex");
  return { review, stamp, count, stamps };
}
function networkError(e) {
  if (/^(腾讯云 COS|tmpfiles[.]org|Litterbox|Uguu|tfLink) · /.test(e.message))
    return message(e);
  const code = hosts.reason(e);
  if (code === "超时" || /^(?:ERR_|ECONN|ENOT|EAI_|ETIME|UND_ERR)/.test(code))
    return code + "，请检查网络或系统代理";
  if (e.code && /^(ENOENT|EACCES|EPERM|ENOSPC|EBUSY|EIO)$/.test(e.code))
    return e.code === "ENOSPC"
      ? "本地磁盘空间不足"
      : "本地文件无法读写（" + e.code + "）";
  return message(e);
}
function reportFor(t) {
  return [
    "AI Creative Studio 1.8.2",
    t.d.type === "video" ? "视频" : "图片",
    t.status,
    "阶段 " + (t.phase || "未记录"),
    "形式 " +
      ({
        public: "临时站点",
        private: "COS",
        cosFirst: "腾讯云优先",
        direct: "图片直传",
        text: "纯文字",
      }[t.channel] || "未记录"),
    "耗时 " + (Number.isFinite(t.elapsedMs) ? t.elapsedMs + " ms" : "未记录"),
    "错误 " + (t.fault || "未记录"),
    "已取得任务号 " + (t.remote ? "是" : "否"),
  ].join(" · ");
}

async function publish(f, t, index, channel) {
  check(
    ["private", "public", "cosFirst"].includes(channel),
    "请先确认上传方式",
  );
  check(channel === "public" || !!cloud(), "上传配置已变更，请重新确认");
  const allowedSites = channel === "private" ? [] : enabled();

  check(fs.existsSync(filename(f)), "本地素材缺失，请重新导入");

  let data = fs.readFileSync(filename(f)),
    ext = f.ext;
  if (f.type === "image") {
    let pic = nativeImage.createFromBuffer(data),
      { width, height } = pic.getSize();
    if (Math.max(width, height) > 2048)
      pic = pic.resize(width > height ? { width: 2048 } : { height: 2048 });
    if (!pic.isEmpty()) {
      ext = "png";
      data = pic.toPNG();
    } else check(ext === "webp", "图片解码失败");
  }
  const record = (entry) => {
    if (t) t.transfer = [...(t.transfer || []), index + " · " + entry];
  };
  // The fallback boundary is the upload + byte verification for THIS asset.
  // Generation, polling, and downloads never enter this retry loop.
  let reason;
  if (channel !== "public") {
    if (t) update(t, "准备素材", index + " · 腾讯云 COS · 上传并校验");
    let signed;
    try {
      signed = await cloudUpload(data, ext, mime[ext]);
    } catch (err) {
      reason = String(err.message || "").startsWith("腾讯云 COS · ")
        ? message(err).split("。")[0]
        : "腾讯云 COS · 上传失败 · E_CONFIG 凭据或配置不可用";
      if (!/上传失败|回读校验失败/.test(reason) || /E_CONFIG/.test(reason))
        throw Error(reason + "。请检查 COS 配置");
      if (channel !== "cosFirst" || !allowedSites.length)
        throw Error(reason + "。仅允许 COS，未转到公开站点");
      record(reason + "，改用临时站点");
    }
    if (signed) {
      record("腾讯云 COS 已验证");
      return { ...f, ...signed };
    }
  }
  let result;
  check(!t?.cancelled, "任务已取消");
  if (t)
    check(
      destination(t.project, t.d.type, true).kind === channel &&
        (!t.uploadSites ||
          t.uploadSites === JSON.stringify(enabled().map((s) => s.name))),
      "上传设置已变化，请重新确认",
    );
  try {
    result = await hosts.upload(
      data,
      ext,
      mime[ext],
      (step) => {
        if (t) update(t, "准备素材", index + " · " + step);
      },
      allowedSites,
    );
  } catch (e) {
    if (!reason) throw e;
    throw Error(reason + " / " + message(e));
  }
  if (t) {
    t.publicRefs = [...(t.publicRefs || []), f.id];
    f.linkTask = t.id;
  } else delete f.linkTask;
  Object.assign(f, result);
  if (t)
    t.transfer = [
      ...(t.transfer || []),
      index + " · " + result.log.join(" → "),
    ];
  put("assets", assets);
  notify();
  return f;
}
function message(e) {
  if (e.name === "TimeoutError") return "连接超时";
  if (e instanceof TypeError || e instanceof SyntaxError)
    return e instanceof SyntaxError
      ? "返回格式异常"
      : "请求失败（" + hosts.reason(e) + "），请检查网络或代理";
  return String(e.message || "发生未知错误")
    .replace(/https?:\/{2}[^\s，。]+/gi, "[链接已隐藏]")
    .replace(
      /(?:q-signature|q-ak|secret(?:key|id)?|authorization|token)\s*[:=]\s*\S+/gi,
      "[凭据已隐藏]",
    )
    .replace(/(?:Bearer\s+|sk-)[\w.-]+/gi, "[凭据已隐藏]")
    .slice(0, 500);
}
async function run(t) {
  if (busy.has(t.id) || t.cancelled) return;
  if (!t.remote && t.d.type === "video" && !t.started) {
    if (
      tasks.filter(
        (x) => activeTask(x) && x.d.type === "video" && (x.started || x.remote),
      ).length >= (get("options", {}).limit || 2)
    )
      return;
    t.started = Date.now();
  }
  busy.add(t.id);
  const ctl = new AbortController();
  controllers.set(t.id, ctl);
  let stage = "prepare";
  let since = Date.now();
  const phase = (name, what) => {
    if (t.cancelled) throw Error("已取消");
    stage = name;
    t.phase = what;
    since = Date.now();
    delete t.fault;
    delete t.elapsedMs;
  };
  phase("prepare", "本地检查");
  try {
    const d = t.d,
      provider = services.route(d.type, t.providerId || "original"),
      k = key(d.type, provider.id);
    check(
      !t.providerBase || t.providerBase === provider.base,
      "原站地址已变更，已停止查询",
    );
    check(
      !t.account ||
        services.find(provider.id).keys[d.type].account === t.account,
      "请切回原提交账户",
    );
    if (!t.remote || d.type === "image") {
      const files = d.refs.map(getAsset);
      const edit = d.type === "image" && d.imageMode === "edit";
      const stamps = files.map((f, i) => localStat(f, i, edit));
      check(
        JSON.stringify(stamps) === JSON.stringify(t.stamps),
        "本地素材变化，请重新检查后提交",
      );
      if (d.type === "video") {
        for (const [i, f] of files.entries()) {
          const index = i + 1 + "/" + files.length;
          check(
            destination(t.project, d.type, true).kind === t.channel &&
              (!t.uploadSites ||
                t.uploadSites === JSON.stringify(enabled().map((s) => s.name))),
            "上传设置已变化，请重新确认",
          );
          phase("upload", "上传参考 " + index);
          update(t, "准备素材");
          files[i] = await uploadOnce(f, t, index, k, provider.base);
        }
        phase("prepare", "直链检查");
        check(
          files.every((f) => f.until > Date.now()),
          "参考直链已过期，请刷新后重试",
        );
      }
      let body = api.payload(
        { ...d, prompt: d.resolved || d.prompt },
        files,
        services.find(provider.id).keys[d.type].models,
      );
      const adapted = t.profile && t.profile.protocol !== "openai";
      if (edit && !adapted) {
        let total = 0;
        for (const f of files) {
          const size = fs.statSync(filename(f)).size;
          check(size > 0 && size <= 50000000, "图生图单张图片不能超过 50 MB");
          total += size;
        }
        check(total < 100000000, "参考图总大小需小于 100 MB");
        body = await api.edits(
          body,
          files.map((f) => ({
            ext: f.ext,
            data: fs.readFileSync(filename(f)),
          })),
          provider.base,
        );
      }
      const inputs =
        adapted && !t.remote
          ? files.map((f) => ({
              ext: f.ext,
              data: fs.readFileSync(filename(f)),
            }))
          : [];
      if (!t.remote) {
        phase("submit", "生成提交");
        t.submitted = Date.now();
        update(t, "正在提交");
      }
      const r = adapted
        ? await channels.image(t, k, provider.base, body, inputs, update, phase)
        : await api.request(
            k,
            edit
              ? "/images/edits"
              : d.type === "image"
                ? "/images/generations"
                : "/videos",
            body,
            provider.base,
            ctl.signal,
          );
      if (d.type === "image") {
        phase("save", "图片保存");
        check(
          typeof r?.data?.[0]?.b64_json === "string",
          "未收到完整图片，请先核对服务端结果",
        );
        const b = Buffer.from(r.data[0].b64_json, "base64");
        t.result = add(
          "生成图片 · " + t.id.slice(0, 6),
          b[0] === 255 ? "jpg" : b[0] === 137 ? "png" : "webp",
          b,
          t.project,
          d.classify?.category || "生成图片",
        );
        return complete(t);
      }
      check(/^[\w-]+$/.test(r.id || ""), "未获得有效任务编号");
      t.remote = r.id;
      update(t, "排队中");
    }
    phase("query", "进度查询");
    const route = "/videos/" + t.remote;
    if (!t.ready) {
      const r = await api.request(
        k,
        route,
        undefined,
        provider.base,
        ctl.signal,
      );
      if (
        typeof r.progress === "number" &&
        r.progress >= 0 &&
        r.progress <= 100
      )
        t.progress = r.progress;
      if (r.status === "failed")
        return update(
          t,
          "生成失败",
          production.reason(r.error?.message || r.error || r.message),
        );
      if (t.cancelled) return;
      if (["in_progress", "queued"].includes(r.status)) {
        update(t, r.status === "queued" ? "排队中" : "生成中");
        setTimeout(() => run(t), 8000);
        return;
      }
      if (r.status !== "completed")
        return update(t, "待查询", "服务端状态暂不明确");
      t.ready = true;
    }
    phase("download", "成片下载");
    update(t, "下载中");
    const data = await api.request(
      k,
      route + "/content",
      undefined,
      provider.base,
      ctl.signal,
    );
    phase("download", "成片保存");
    const shot = get("ui", {})
      .projects.find((p) => p.id === t.project)
      ?.nodes.find((n) => n.id === t.node);
    t.version =
      1 +
      Math.max(
        0,
        ...tasks
          .filter(
            (x) =>
              x.node === t.node &&
              x.project === t.project &&
              (x.result || x.version),
          )
          .map((x, i) => x.version || i + 1),
      );
    t.result = add(
      (shot?.title || "镜" + String(shot?.order || 1).padStart(2, "0")) +
        " · " +
        d.resolution +
        " · v" +
        t.version,
      "mp4",
      data,
      t.project,
      "成品",
      String(shot?.order || 1).padStart(2, "0") +
        "-" +
        safePart(shot?.title || "镜头") +
        "_" +
        safePart(d.resolution) +
        "_v" +
        t.version,
    );
    complete(t);
  } catch (e) {
    const state =
      stage === "submit" && /^HTTP (400|402|403|429) /.test(e.message)
        ? "生成失败"
        : {
            prepare: "准备失败",
            upload: "准备失败",
            save: "待核对",
            submit: "待核对",
            query: "待查询",
            download: "下载中断",
          }[stage];
    t.elapsedMs = Date.now() - since;
    t.fault =
      String(hosts.reason(e)).match(
        /^(?:ERR_[A-Z0-9_]+|HTTP [0-9]{3}|ECONNRESET|超时|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ENOSPC)$/,
      )?.[0] ||
      String(e.message).match(
        /ERR_[A-Z0-9_]+|HTTP [0-9]{3}|ECONNRESET|超时|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ENOSPC/,
      )?.[0] ||
      "未分类";
    const tip =
      state === "生成失败"
        ? "。请核对参数或账户后重试"
        : state === "待核对"
          ? "。请先核对账单与任务，切勿直接重发"
          : state === "准备失败"
            ? "。未提交生成"
            : "。可继续查询或下载，无需重新生成";
    update(
      t,
      state,
      t.phase +
        " · " +
        networkError(e)
          .replace(/。未提交生成。?$/, "")
          .replace(/[。 ]+$/, "") +
        tip,
    );
  } finally {
    controllers.delete(t.id);
    busy.delete(t.id);
    setImmediate(pump);
  }
}
async function approve(route) {
  let detail = "仅获取直链，不生成作品。";
  if (route.kind !== "public")
    detail += "先上传到腾讯云 COS，签名链接约 1 小时有效，持链接者可读。";
  if (route.kind === "private") detail += "失败后停止。";
  if (route.sites)
    detail +=
      "\n" +
      (route.kind === "cosFirst"
        ? "COS 上传或回读失败时自动改用公开站点。"
        : "将上传到公开站点。") +
      "依次尝试 " +
      route.sites.join(" → ") +
      "，验证成功即停止。失败也可能留下副本，持链接者可读。请勿上传敏感资料。";
  const r = await studioMessage(win, {
    type: "question",
    message: "确认获取临时直链？",
    detail,
    buttons: ["取消", "上传素材"],
    defaultId: 0,
    cancelId: 0,
  });
  return r.response === 1;
}
let sending = false;
const titleColors = (light) => ({
  color: light ? "#ffffff" : "#121215",
  symbolColor: light ? "#343349" : "#eeeeef",
  height: 62,
});
const production = require("./production");

const uploadOnce = production.uploader({ get, put, publish, filename, mime });
function pump() {
  for (const t of tasks)
    if (
      t.d.type === "video" &&
      !t.started &&
      !t.remote &&
      ["准备提交", "准备素材"].includes(t.status)
    )
      run(t);
}
const ops = {
  relocateCover: async (key) => {
    const f = getAsset(key);
    check(f && !f.trash && f.hash, "缺少原始文件校验信息，请重新导入");
    const dest = filename(f);
    if (!fs.existsSync(dest)) {
      const pick = await dialog.showOpenDialog(win, {
        title: "重新定位相同原件",
        properties: ["openFile"],
        filters: [{ name: f.type, extensions: [f.ext] }],
      });
      if (pick.canceled) return;
      const src = pick.filePaths[0],
        expected = f.hash;
      check((await fs.promises.stat(src)).size === f.bytes, "文件大小不符");
      const bytes = await fs.promises.readFile(src);
      check(
        getAsset(key) === f && vault.hash(bytes) === expected,
        "不是原文件，已取消恢复",
      );
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });
      await fs.promises.writeFile(dest, bytes, { flag: "wx" });
    }
    check(
      vault.hash(await fs.promises.readFile(dest)) === f.hash,
      "本地原件校验失败",
    );
    for (const x of assets)
      if (filename(x) === dest && x.hash === f.hash) delete x.missing;
    put("assets", assets);
    return info();
  },
  options: (o) => {
    check(
      Number.isInteger(o.limit) && o.limit >= 1 && o.limit <= 8,
      "并发应为 1–8",
    );
    put("options", { limit: o.limit });
    pump();
    return info();
  },
  cancel: (k) => {
    const t = tasks.find((x) => x.id === k);
    check(t && activeTask(t), "任务已结束");
    t.cancelled = true;
    controllers.get(t.id)?.abort();
    update(t, "已取消", "已停止本地任务，已提交的上游请求仍可能计费");
    pump();
  },
  probe: (ids) =>
    ids.map((k) => production.probe(filename(getAsset(k)), getAsset(k))),
  frame: async (a) =>
    add(
      "衔接帧",
      "png",
      await production.frame(filename(getAsset(a.file)), a.time),
      a.project,
      "衔接帧",
    ),
  compress: async (a) =>
    add(
      "轻量副本",
      "mp4",
      await production.compress(filename(getAsset(a.file)), root),
      a.project,
      "video",
    ),
  publicCopy: (k) => {
    const f = getAsset(k);
    return add(f.name, f.ext, fs.readFileSync(filename(f)), "public");
  },
  openVideos: (pid) =>
    require("electron").shell.openPath(projectDir(pid, "videos")),
  openExports: (pid) =>
    require("electron").shell.openPath(
      get("lastExport." + pid, projectDir(pid, "exports")),
    ),
  rough: async (pid) => {
    check(!exporting.has(pid), "正在导出");
    exporting.add(pid);
    try {
      const p = get("ui", {}).projects.find((p) => p.id === pid);
      const file = await production.rough(
        production.ordered(p, tasks, getAsset, filename),
        projectDir(pid, "exports"),
      );
      put("lastExport." + pid, path.dirname(file));
      return add(
        "粗剪预览",
        "mp4",
        fs.readFileSync(file),
        pid,
        "粗剪",
        path.basename(file, ".mp4"),
      );
    } finally {
      exporting.delete(pid);
    }
  },
  zip: async (a) => {
    check(!busy.size && !tasks.some(activeTask), "请等待任务完成");
    copying = true;
    try {
      const out = await production.zip(a, usageSnapshot(), {
        dialog,
        win,
        vault,
        media,
        root,
        mime,
        transact,
      });
      if (out?.ui) {
        tasks = out.tasks;
        assets = out.assets;
        return ops.init();
      }
      return out;
    } finally {
      copying = false;
    }
  },
  deleteProject: ({ pid, permanent, replacement }) => {
    const ui = get("ui", {}),
      p = ui.projects.find((o) => o.id === pid);
    check(p && typeof permanent === "boolean", "项目不存在或确认无效");
    check(
      !exporting.has(pid) &&
        !sending &&
        !tasks.some(
          (t) => t.project === pid && (busy.has(t.id) || activeTask(t)),
        ),
      "该项目仍有生成或导出任务，请先停止或等待完成",
    );
    const next = {
      ...ui,
      projects: ui.projects.filter((x) => x.id !== pid),
      current: { ...ui.current },
    };
    if (next.current[p.mode] === pid) {
      let other = next.projects.find((x) => x.mode === p.mode);
      if (!other) {
        check(
          replacement?.mode === p.mode &&
            replacement.id !== pid &&
            !ui.projects.some((x) => x.id === replacement.id) &&
            !replacement.nodes.length,
          "新建空项目失败",
        );
        next.projects.push((other = replacement));
      }
      next.current[p.mode] = other.id;
    }
    let report = {};
    if (permanent)
      report = require("./project-cleanup")({
        pid,
        ui,
        assets,
        tasks,
        folders: get("projectFolders", {}),
        root,
        filename,
        outputs: get("outputs." + pid, []),
        lastExport: get("lastExport." + pid, ""),
        videoRoot: get("dirs", {}).video,
        commit: (fields) => {
          if (next.usage) {
            const keep = new Set(fields.assets.map((f) => f.id));
            next.usage = Object.fromEntries(
              Object.entries(next.usage).filter(([k]) => keep.has(k)),
            );
          }
          transact({ ...fields, ui: next });
          assets = fields.assets;
          tasks = fields.tasks;
        },
      });
    else put("ui", next);
    pendingReview = null;
    return { report, db: ops.init() };
  },
  erase: ({ ids, ui }) => {
    const gone = assets.filter((f) => ids.includes(f.id));
    check(
      !tasks.some(
        (t) =>
          (activeTask(t) || busy.has(t.id)) &&
          t.d.refs.some((k) => ids.includes(k)),
      ),
      "任务正在使用此素材",
    );
    const rest = assets.filter((f) => !ids.includes(f.id));
    const jobs = tasks.map((t) => {
      if (activeTask(t) || busy.has(t.id)) return t;
      let x = structuredClone(t);
      if (ids.includes(x.result)) {
        delete x.result;
        x.notice = "成品已永久删除";
      }
      production.unlinkDraft(x.d, ids);
      return x;
    });
    production.retire(gone, rest, filename, root, () =>
      transact({ assets: rest, tasks: jobs, ui, uploads: {} }),
    );
    assets = rest;
    tasks = jobs;
    return info();
  },
  libraryThumbnail: async (id) => {
    const f = getAsset(id);
    check(
      f && !f.trash && !f.missing && ["image", "video"].includes(f.type),
      "预览不可用",
    );
    try {
      const img =
        f.type === "video"
          ? await nativeImage.createThumbnailFromPath(filename(f), {
              width: 640,
              height: 640,
            })
          : nativeImage.createFromPath(filename(f));
      const { width, height } = img.getSize();
      check(width && height, "无法读取预览");
      return (
        Math.max(width, height) > 640
          ? img.resize(width >= height ? { width: 640 } : { height: 640 })
          : img
      )
        .toJPEG(78)
        .toString("base64");
    } catch {
      throw Error("当前系统无法生成此文件的缩略图");
    }
  },
  theme: (light) => {
    require("electron").nativeTheme.themeSource = light ? "light" : "dark";
    win.setTitleBarOverlay(titleColors(light));
  },
  transfer,
  consolidate: async () => {
    check(!busy.size && !tasks.some(activeTask), "请等待生成完成");
    const choice = await studioMessage(win, {
      message: "合并内容完全相同的本机文件？",
      detail:
        "按字节校验后共用一份原件。保留所有名称、商品、项目和任务引用。仅释放工作台内多余的文件副本。",
      buttons: ["取消", "确认整理"],
      defaultId: 0,
      cancelId: 0,
    });
    if (choice.response !== 1) return;
    check(
      !busy.size && !tasks.some(activeTask) && !copying,
      "请等待当前操作完成",
    );
    return media.fold(() => put("assets", assets));
  },
  purge: (k) => {
    const f = getAsset(k);
    check(f?.trash, "请先移入回收站");
    const ui = get("ui", {});
    const used = (d) =>
      ["refs", "paused", "imageRefs", "videoRefs"].some((field) =>
        d?.[field]?.includes(k),
      );
    const owner = ui.products?.find((x) => x.media.includes(k));
    check(!owner, "商品档案正在使用此素材 · " + owner?.name + "，请先解除关联");
    const hit = ui.projects?.find(
      (p) =>
        used(p.draft) ||
        used(p.backup) ||
        p.nodes.some(
          (n) =>
            n.asset === k ||
            used(n.d) ||
            tasks.some(
              (t) =>
                t.result === k &&
                (n.origin === t.id || (n.id === t.node && t.project === p.id)),
            ),
        ),
    );
    check(!hit, "请先解除项目中的引用或分镜关联 · " + hit?.name);
    check(
      !tasks.some(
        (t) =>
          used(t.d) &&
          ["准备素材", "正在提交", "准备提交", "生成中", "排队中"].includes(
            t.status,
          ),
      ),
      "任务正在使用此素材",
    );
    check(
      !tasks.some(
        (t) => used(t.d) && ui.projects?.some((p) => p.id === t.project),
      ),
      "项目历史仍在引用该素材，请先查看引用去向",
    );
    media.remove(f);
    assets = assets.filter((x) => x !== f);
    for (const t of tasks) {
      if (t.result === k) {
        delete t.result;
        t.notice = "成品已永久删除";
      }
      if (used(t.d)) {
        t.d.refs = t.d.refs.filter((x) => x !== k);
        t.notice = "有参考已永久删除，再次编辑前请检查素材";
      }
    }
    put("assets", assets);
    put("tasks", tasks);
    notify();
    return info();
  },
  manage: ({ id, name, trash, labels }) => {
    const f = getAsset(id);
    check(f, "素材不存在");
    if (name !== undefined) {
      check(
        typeof name === "string" && name.trim() && name.length <= 90,
        "请输入有效名称",
      );
      f.name = name.trim();
    }
    if (labels !== undefined) {
      check(
        Array.isArray(labels) &&
          labels.length <= 25 &&
          labels.every((s) => typeof s === "string" && s.length <= 64),
        "最多输入 25 个标签，每个最多 64 字",
      );
      f.labels = [...new Set(labels)];
    }
    if (typeof trash === "boolean") f.trash = trash;
    put("assets", assets);
    return info();
  },
  copy: (text) => require("electron").clipboard.writeText(String(text)),
  cos: async (c) => {
    check(!tasks.some((t) => t.status === "准备素材"), "请等待上传完成");
    if (c) {
      check(safeStorage.isEncryptionAvailable(), "本机加密不可用");
      const encrypted = safeStorage
        .encryptString(JSON.stringify(c))
        .toString("base64");
      await require("./cos")(
        c,
        nativeImage
          .createFromBitmap(Buffer.alloc(256, 255), { width: 8, height: 8 })
          .toPNG(),
        "png",
        "image/png",
      );
      put("cos", encrypted);
    } else put("cos", null);
    return info();
  },
  batch: async (pid) => {
    check(!exporting.has(pid), "正在导出");
    exporting.add(pid);
    try {
      const p = get("ui", {}).projects?.find(
        (p) => p.id === pid && p.mode === "canvas",
      );
      check(p, "找不到画布");
      const r = await dialog.showOpenDialog(win, {
        properties: ["openDirectory", "createDirectory"],
      });
      if (r.canceled) return;
      const dir = fs.mkdtempSync(
        path.join(projectDir(pid, "exports", r.filePaths[0]), "采用版-"),
      );
      put("lastExport." + pid, dir);
      const written = [];
      try {
        return production.exportShots(
          production.ordered(p, tasks, getAsset, filename),
          dir,
          written,
        );
      } finally {
        rememberOutputs(pid, r.filePaths[0], written);
      }
    } finally {
      exporting.delete(pid);
    }
  },

  providers: (names) => {
    check(
      !sending && !tasks.some((t) => t.status === "准备素材"),
      "请等素材上传完成",
    );
    const list = hosts.sites
      .filter((s) => names.includes(s.name))
      .map((s) => s.name);

    put("providers", list);
    return info();
  },
  directory: async ({ kind, reset }) => {
    check(["image", "video"].includes(kind), "无效类型");
    const dirs = get("dirs", {});
    if (reset) delete dirs[kind];
    else {
      const r = await dialog.showOpenDialog(win, {
        properties: ["openDirectory", "createDirectory"],
      });
      if (!r.canceled)
        dirs[kind] = require("./storage").checkDir(r.filePaths[0]);
    }
    put("dirs", dirs);
    return info();
  },
  ingest: (items) =>
    items.map(({ name, bytes, project, category }) => {
      const ext = path.extname(name).slice(1).toLowerCase();
      check(
        Object.hasOwn(mime, ext) &&
          bytes instanceof Uint8Array &&
          bytes.length > 0 &&
          bytes.length <= 100000000,
        "请选择 100 MB 以内的支持格式",
      );
      return add(
        path.basename(name),
        ext,
        Buffer.from(bytes),
        project,
        category,
      );
    }),
  diagnose: async (project) => {
    const policy = projectPolicy(project);
    check(policy !== "blocked", "本项目禁止上传，请先更改项目上传方式");
    check(policy !== "private" || cloud(), "请先配置腾讯云 COS");
    check(policy !== "unselected", "请先在项目栏选择上传方式");
    if (cloud() && policy !== "public") {
      if (
        (
          await studioMessage(win, {
            message: "上传测试色块到 COS 并回读？",
            detail: "本次只检查腾讯云，不触发临时站点或付费生成。",
            buttons: ["取消", "检测"],
          })
        ).response !== 1
      )
        return "";
      await cloudUpload(
        nativeImage
          .createFromBitmap(Buffer.alloc(256, 255), { width: 8, height: 8 })
          .toPNG(),
        "png",
        "image/png",
      );
      return "COS 上传及回读通过";
    }
    const list = enabled();
    const r = await studioMessage(win, {
      type: "question",
      buttons: ["取消", "开始检测"],
      cancelId: 0,
      defaultId: 0,
      message: "检测模型权限、素材上传和直链？",
      detail:
        "仅向模型服务验证已配置密钥。逐站上传程序生成的公开测试色块，不上传个人文件，不生成作品。" +
        list.map(hosts.label).join("、"),
    });
    if (r.response !== 1) return "";
    const bytes = nativeImage
      .createFromBitmap(Buffer.alloc(32 * 32 * 4, 255), {
        width: 32,
        height: 32,
      })
      .toPNG();
    const lines = [];
    for (const kind of ["video", "image"]) {
      const name = kind === "video" ? "视频" : "图片";
      if (!config[kind]) {
        lines.push(name + "未配置");
        continue;
      }
      try {
        const r = await api.request(
          key(kind),
          "/models",
          undefined,
          services.route(kind).base,
        );
        lines.push(
          name +
            " · 可用模型 " +
            r.data.filter((x) => config[kind].models.includes(x.id || x))
              .length,
        );
      } catch (e) {
        lines.push(name + " · " + hosts.reason(e));
      }
    }
    for (const site of list) {
      try {
        await hosts.attempt(site, bytes, "png", "image/png");
        lines.push(site.name + " · 上传和回读通过");
      } catch (err) {
        lines.push(err.message);
      }
    }
    return lines.join("\n");
  },
  uninstall: async () => {
    const file = path.join(
      path.dirname(process.execPath),
      "Uninstall AICreativeStudio.exe",
    );
    check(
      app.isPackaged && fs.existsSync(file),
      "当前目录没有卸载程序，请在 Windows 设置的“应用”中卸载安装版",
    );
    check(!busy.size && !sending, "仍有任务正在处理，请稍后再卸载");
    const choice = await studioMessage(win, {
      type: "warning",
      message: "退出工作台并启动卸载向导？",
      detail:
        "卸载不会清除本地项目、素材和已保存的密钥。如需移除密钥，请先在 API 设置中删除。",
      buttons: ["取消", "打开卸载向导"],
      defaultId: 0,
      cancelId: 0,
    });
    if (choice.response !== 1) return;
    const error = await require("electron").shell.openPath(file);
    check(!error, "无法启动卸载向导，请使用 Windows 设置中的应用管理");
    app.quit();
  },
  init: () => ({ ...info(), state: get("ui", null) }),
  info,
  save: (s) => {
    put("ui", s);
  },
  configure: async (args) => {
    check(!editingService, "请等待上一次验证结束");
    editingService = true;
    try {
      await services.change(args);
      refreshConfig();
      pendingReview = null;
      return info();
    } finally {
      editingService = false;
    }
  },
  pick: async () => {
    const r = await dialog.showOpenDialog(win, {
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "本地素材", extensions: Object.keys(mime) }],
    });
    const ids = [];
    for (const file of r.filePaths) {
      const ext = path.extname(file).slice(1).toLowerCase();
      if (["mp4", "mov"].includes(ext) && fs.statSync(file).size > 100000000) {
        const r = await studioMessage(win, {
          message: "视频超过 100 MB，生成轻量副本？",
          detail: "保留原件，仅使用前 30 秒。",
          buttons: ["跳过", "压缩导入"],
        });
        if (r.response === 1)
          ids.push(
            add("轻量副本", "mp4", await production.compress(file, root)),
          );
        continue;
      }
      check(
        Object.hasOwn(mime, ext) && fs.statSync(file).size <= 100000000,
        "请选择 100 MB 以内的支持格式",
      );
      ids.push(add(path.basename(file), ext, fs.readFileSync(file)));
    }
    return ids;
  },
  export: async (k) => {
    const f = getAsset(k),
      r = await dialog.showSaveDialog(win, {
        defaultPath: path.join(
          require("./storage").allowed(get("dirs", {})[f.type])
            ? get("dirs", {})[f.type]
            : app.getPath("downloads"),
          "Studio-" + f.id.slice(0, 8) + "." + f.ext,
        ),
        filters: [{ name: f.type, extensions: [f.ext] }],
      });
    if (!r.canceled) {
      fs.copyFileSync(filename(f), r.filePath);
      return true;
    }
  },
  link: async ({ id: k, project, task }) => {
    const f = getAsset(k);
    localStat(f, 0, false);
    const route = destination(project, "video", true);
    if (route.kind === "public" && allowed(f) && f.until > Date.now() && f.url)
      return { url: f.url, kind: route.kind };
    if (task) {
      check(
        route.kind !== "private" &&
          allowed(f) &&
          f.url &&
          f.until > Date.now() &&
          f.linkTask === task &&
          tasks.some(
            (t) =>
              t.id === task &&
              t.project === project &&
              t.publicRefs?.includes(k),
          ),
        "这条直链已过期或被更新，请从素材库重新获取",
      );
      return { url: f.url, kind: "public" };
    }
    if (await approve(route)) {
      check(
        JSON.stringify(route) ===
          JSON.stringify(destination(project, "video", true)),
        "上传方式已更改，请重新确认",
      );
      const signed = await publish(f, null, null, route.kind);
      return {
        url: signed.url,
        kind: signed.site === "COS" ? "private" : "public",
      };
    }
  },
  verifyAsset: ({ file, hash }) => {
    const f = getAsset(file);
    check(
      f &&
        !f.trash &&
        !f.missing &&
        hash &&
        hash === f.hash &&
        require("crypto")
          .createHash("sha256")
          .update(fs.readFileSync(filename(f)))
          .digest("hex") === hash,
      "素材缺失或已变化，请重新导入并核对",
    );
    return true;
  },
  preflight: (args) => prepare(args).review,
  preview: (args) => {
    pendingReview = null;
    try {
      const { review, stamp } = prepare(args);
      pendingReview = { ticket: id(), stamp };
      return { ...review, ticket: pendingReview.ticket };
    } catch (e) {
      return { issue: message(e), index: e.index };
    }
  },
  diagnostic: (k) => {
    const t = tasks.find((x) => x.id === k);
    check(t, "找不到任务");
    require("electron").clipboard.writeText(reportFor(t));
  },
  create: async ({
    d,
    project,
    node,
    confirmed,
    ticket,
    operation,
    approval,
  }) => {
    const previous = pendingReview;
    pendingReview = null;
    check(
      confirmed === true && previous && previous.ticket === ticket,
      "请先确认本次生成",
    );
    const { review, stamp, count, stamps } = prepare({ d, project, node });
    if (d.refs.length)
      for (const k of d.refs) {
        const f = getAsset(k),
          report = production.probe(filename(f), f);
        check(!report.issues.length, f.name + " · " + report.issues.join("、"));
      }
    check(stamp === previous.stamp, "参考、费用或上传配置已更改，请重新确认");
    if (operation)
      check(!tasks.some((t) => t.operation === operation), "该审批已经提交");
    sending = true;
    try {
      const t = {
        id: id(),
        project,
        node,
        d,
        created: Date.now(),
        operation,
        approval,
        account: config[d.type].account,
        profile: config[d.type].profiles?.[d.model],
        queueVersion: 1,
        channel: review.route.kind,
        uploadSites: JSON.stringify(enabled().map((s) => s.name)),

        providerId: review.service.id,
        providerBase: review.service.base,
        providerName: review.service.name,
        stamps,
      };
      for (const k of d.refs) getAsset(k).lastUsed = Date.now();
      if (d.refs.length) put("assets", assets);
      async function sequence() {
        for (let i = 0; i < count; i++) {
          const job = i
            ? {
                ...t,
                id: id(),
                created: Date.now(),
                result: undefined,
                status: null,
                error: "",
                saved: undefined,
                notice: "",
              }
            : t;
          if (count > 1) {
            job.group = t.id;
            job.number = i + 1;
          }
          tasks.push(job);
          update(job, d.refs.length ? "准备素材" : "准备提交");
          await run(job);
          if (job.status !== "已完成") {
            if (count > 1) {
              job.notice = "已停止后续生成，请核对第 " + (i + 1) + " 张";
              update(job, job.status, job.error);
            }
            break;
          }
        }
      }
      sequence();
      return t.id;
    } finally {
      sending = false;
    }
  },
  resume: (k) => {
    const t = tasks.find((x) => x.id === k);
    check(
      t?.remote &&
        ["下载中断", "待查询"].includes(t.status) &&
        services.find(t.providerId || "original")?.keys[t.d.type] &&
        !editingService,
      "请检查视频设置或任务状态",
    );
    run(t);
  },
};
protocol.registerSchemesAsPrivileged([
  { scheme: "aistudio", privileges: { standard: true, secure: true } },
  {
    scheme: "aimedia",
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
    },
  },
]);
let readyStorage = true;
try {
  require("./storage").setup(app);
} catch (e) {
  readyStorage = false;
  dialog.showErrorBox(
    "AI Creative Studio工作目录不可用",
    "请将程序完整解压到 D、E 等非系统盘的可写 NTFS 文件夹。不会回退到 C 盘。\n" +
      e.message,
  );
}
if (!readyStorage || !app.requestSingleInstanceLock()) app.quit();
else
  app.whenReady().then(() => {
    setInterval(() => {
      let dirty = false;
      for (const f of assets)
        if (f.url && f.until <= Date.now()) {
          delete f.url;
          dirty = true;
        }
      if (dirty) {
        put("assets", assets);
        notify();
      }
    }, 60000);
    app.setAppUserModelId("studio.ai.creative");
    root = path.join(app.getPath("userData"), "media");
    fs.mkdirSync(root, { recursive: true });
    db = new DatabaseSync(path.join(app.getPath("userData"), "studio.db"));
    db.exec(
      "PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS store(name TEXT PRIMARY KEY,data TEXT)",
    );
    require("./storage").snapshotBeforeUpgrade(
      db,
      app.getPath("userData"),
      get("ui", null),
    );
    // One-time, credential-free rollback copy before the first 1.8.2 write.
    const oldUI = get("ui", null);
    const backup = path.join(
      app.getPath("userData"),
      "backup-before-1.8.2.json",
    );
    if (oldUI && oldUI.reviewVersion !== "1.8.2" && !fs.existsSync(backup)) {
      const copy = {
        ui: oldUI,
        assets: get("assets", []),
        tasks: get("tasks", []),
      };
      const data = JSON.stringify(copy, (k, v) =>
        ["url", "until", "secret", "token"].includes(k) ? undefined : v,
      );
      fs.writeFileSync(backup + ".tmp", data, { mode: 0o600 });
      fs.renameSync(backup + ".tmp", backup);
    }
    tasks = get("tasks", []);
    assets = get("assets", []);
    media = vault.store(root, () => assets, nativeImage);
    services = require("./services").services(
      get("apiServices", null),
      get("config", {}),
      safeStorage,
      (settings) => transact({ apiServices: settings, config: {} }),
      runningAt,
    );
    refreshConfig();
    for (const f of assets) {
      if (!fs.existsSync(filename(f))) f.missing = true;
      else if (f.missing) delete f.missing;
    }
    for (const f of assets)
      if (!f.hash) {
        try {
          media.identify(f);
        } catch {
          f.missing = true;
        }
      }

    for (const f of assets) if (f.until < Date.now()) delete f.url;
    put("assets", assets);
    protocol.handle("aistudio", require("./covers")(root, getAsset, filename));
    protocol.handle("aimedia", (req) => {
      const f = getAsset(new URL(req.url).pathname.slice(1));
      if (!f) return new Response("", { status: 404 });
      let file = filename(f);
      if (new URL(req.url).hostname === "thumb") {
        try {
          file = media.thumbnail(f);
        } catch {}
      }
      return net.fetch(pathToFileURL(file).href, {
        headers: req.headers,
      });
    });
    ipcMain.handle("studio", async (e, name, arg) => {
      try {
        check(
          e.senderFrame === win.webContents.mainFrame &&
            Object.hasOwn(ops, name),
          "无效操作",
        );
        check(
          !copying || ["init", "info"].includes(name),
          "备份或恢复进行中，请稍候",
        );
        return { value: await ops[name](arg) };
      } catch (err) {
        return { error: message(err) };
      }
    });
    const light =
      get("ui", null)?.cinemaTheme && get("ui", null)?.light === true;
    require("electron").nativeTheme.themeSource = light ? "light" : "dark";
    win = new BrowserWindow({
      titleBarStyle: "hidden",
      titleBarOverlay: titleColors(light),
      width: 1450,
      height: 930,
      minWidth: 1080,
      minHeight: 700,
      title: "AI Creative Studio",
      icon: path.join(__dirname, "icon.ico"),
      autoHideMenuBar: true,
      backgroundColor: light ? "#fafaff" : "#121215",
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.removeMenu();
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.webContents.session.setPermissionRequestHandler((wc, p, cb) =>
      cb(false),
    );
    app.on("second-instance", () => {
      win.show();
      win.restore();
      win.focus();
    });
    for (const t of tasks) {
      if (
        !t.remote &&
        t.d.type === "video" &&
        !t.started &&
        t.approval &&
        t.queueVersion === 1 &&
        ["准备素材", "准备提交"].includes(t.status)
      ) {
        run(t);
        continue;
      }
      if (["准备素材", "准备提交"].includes(t.status) && t.channel)
        update(
          t,
          "准备失败",
          "素材准备被中断，未提交生成。请检查上传状态后再操作",
        );
      else if (["准备素材", "准备提交", "正在提交"].includes(t.status))
        update(t, "待核对", "上次操作中断，请先核对账单，不会自动重发");
      if (
        ["排队中", "生成中", "下载中", "待查询", "下载中断"].includes(
          t.status,
        ) &&
        t.remote &&
        !t.cancelled
      ) {
        if (services.find(t.providerId || "original")?.keys[t.d.type]) run(t);
        else update(t, "待查询");
      }
    }
    require("./bridge")(
      win,
      ops,
      get("agentEnabled", false),
      get("aiFolder", ""),
      (v) => put("aiFolder", v),
    );
    const connection = ops.connection;
    ops.connection = async (a) => {
      const res = await connection(a);
      put("agentEnabled", res.running);
      return res;
    };
    win.loadFile(path.join(__dirname, "index.html"));
  });
app.on("window-all-closed", () => app.quit());

function studioMessage(w, { message, detail, buttons }) {
  return w.webContents
    .executeJavaScript(
      "askStudio(..." +
        JSON.stringify([message, detail || "", buttons[1]]) +
        ")",
    )
    .then((ok) => ({ response: ok ? 1 : 0 }));
}
