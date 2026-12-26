const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const ok = (value, why) => {
  if (!value) throw Error(why);
};
const onDisk = (f) => f.blob || f.id + "." + f.ext;
const safeFile = /^[a-f0-9-]{36}\.(jpg|jpeg|webp|png|mp4|mov|mp3|m4a|wav)$/i;
function store(root, all, nativeImage) {
  const cache = path.join(root, "thumbs");
  fs.mkdirSync(cache, { recursive: true });
  function filename(f) {
    const leaf = onDisk(f);
    ok(
      safeFile.test(leaf) ||
        /^projects\/[\p{L}\p{N}_ -]{1,55}_[a-f0-9]{8}\/videos\/(?:\d+-|粗剪-)[\p{L}\p{N}_ -]{1,130}\.mp4$/u.test(
          leaf,
        ) ||
        (/^(?:[a-f0-9-]{36}|public)\/[\w\u4e00-\u9fa5-]{1,40}\//i.test(leaf) &&
          leaf.split("/").length === 3 &&
          safeFile.test(leaf.split("/")[2])),
      "无效的媒体编号",
    );
    return path.join(root, leaf);
  }
  function identify(f, bytes) {
    const loc = filename(f),
      info = fs.statSync(loc);
    if (f.hash && f.modifiedOnDisk === info.mtimeMs && f.bytes === info.size)
      return f;
    bytes ??= fs.readFileSync(loc);
    f.hash = hash(bytes);
    f.bytes = bytes.length;
    f.modifiedOnDisk = info.mtimeMs;
    f.created ??= info.birthtimeMs;
    if (f.type === "image") {
      const pic = nativeImage.createFromBuffer(bytes);
      if (!pic.isEmpty()) Object.assign(f, pic.getSize());
    }
    return f;
  }
  function existing(digest, bytes, ext) {
    return all().find((old) => {
      if (old.ext !== ext || old.bytes !== bytes.length || old.hash !== digest)
        return false;
      try {
        return (
          identify(old).hash === digest &&
          fs.readFileSync(filename(old)).equals(bytes)
        );
      } catch {
        return false;
      }
    });
  }
  function save(f, bytes) {
    const digest = hash(bytes),
      old = f.blob ? null : existing(digest, bytes, f.ext);
    if (old) f.blob = onDisk(old);
    else fs.writeFileSync(filename(f), bytes, { flag: "wx" });
    f.created = Date.now();
    identify(f, bytes);
  }
  function thumbnail(f) {
    if (f.type !== "image" || !f.hash || f.bytes < 75000) return filename(f);
    const file = path.join(cache, f.hash + ".png");
    if (!fs.existsSync(file)) {
      const p = nativeImage.createFromPath(filename(f));
      if (p.isEmpty()) return filename(f);
      const { width, height } = p.getSize();
      if (Math.max(width, height) < 400) return filename(f);
      const buf = p
        .resize(width > height ? { width: 400 } : { height: 400 })
        .toPNG();
      fs.writeFileSync(file, buf);
    }
    return file;
  }
  function remove(f) {
    if (!all().some((a) => a.id !== f.id && onDisk(a) === onDisk(f))) {
      try {
        fs.unlinkSync(filename(f));
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
    }
    if (f.hash && !all().some((a) => a.id !== f.id && a.hash === f.hash)) {
      try {
        fs.unlinkSync(path.join(cache, f.hash + ".png"));
      } catch {}
    }
  }
  function fold(commit) {
    const seen = new Map(),
      retire = new Set(),
      changes = [];
    let saved = 0;
    for (const f of all()) {
      const file = filename(f);
      if (!fs.existsSync(file)) continue;
      identify(f);
      const key = f.hash + "." + f.ext,
        prior = seen.get(key);
      if (!prior) {
        seen.set(key, f);
        continue;
      }
      if (file === filename(prior)) continue;
      if (!fs.readFileSync(file).equals(fs.readFileSync(filename(prior))))
        continue;
      changes.push([f, onDisk(prior), prior.modifiedOnDisk]);
      if (!retire.has(file)) saved += f.bytes;
      retire.add(file);
    }
    const priorFiles = changes.map(([a]) => [a, a.blob, a.modifiedOnDisk]);
    for (const [a, b, time] of changes) {
      a.blob = b;
      a.modifiedOnDisk = time;
    }
    try {
      commit();
    } catch (err) {
      for (const [a, b, time] of priorFiles) {
        if (b) a.blob = b;
        else delete a.blob;
        a.modifiedOnDisk = time;
      }
      throw err;
    }
    let skipped = 0;
    for (const file of retire) {
      if (all().some((a) => filename(a) === file)) continue;
      try {
        fs.unlinkSync(file);
      } catch {
        skipped++;
      }
    }
    return { count: retire.size - skipped, saved, skipped };
  }
  return { filename, save, identify, thumbnail, remove, fold, existing };
}
// A portable snapshot contains only user work. No app settings, service keys, or transient links.
function clean(data) {
  return JSON.parse(
    JSON.stringify(data, (k, v) =>
      [
        "url",
        "until",
        "linkTask",
        "token",
        "secret",
        "secretId",
        "secretKey",
        "apiKey",
        "config",
        "providers",
        "cos",
        "saved",
        "publicRefs",
        "stamps",
        "blob",
        "modifiedOnDisk",
        "providerBase",
        "siteBase",
      ].includes(k)
        ? undefined
        : v,
    ),
  );
}
async function digestFile(file) {
  const h = crypto.createHash("sha256");
  for await (const b of fs.createReadStream(file)) h.update(b);
  return h.digest("hex");
}
async function exportFolder(parent, snapshot, media, report = () => {}) {
  const folder = await fs.promises.mkdtemp(
    path.join(parent, "AIStudio-" + new Date().toISOString().slice(0, 10) + "-"),
  );
  const target = path.join(folder, "media");
  await fs.promises.mkdir(target);
  const data = clean(snapshot),
    done = new Set();
  for (const [i, f] of data.assets.entries()) {
    const src = media.filename(snapshot.assets[i]);
    ok(fs.existsSync(src), "找不到原件，请检查素材 " + f.name);
    const digest = await digestFile(src);
    f.hash = digest;
    f.bytes = fs.statSync(src).size;
    if (!done.has(digest)) {
      const dst = path.join(target, digest);
      await fs.promises.copyFile(src, dst, fs.constants.COPYFILE_EXCL);
      ok((await digestFile(dst)) === digest, "复制校验失败，请重新备份");
      done.add(digest);
    }
    report(i + 1, data.assets.length);
  }
  const meta = JSON.stringify({
    format: "aistudio/1.5",
    created: Date.now(),
    ...data,
  });
  fs.writeFileSync(path.join(folder, "manifest.sha256"), hash(meta), {
    flag: "wx",
  });
  fs.writeFileSync(path.join(folder, "manifest.json"), meta, { flag: "wx" });
  return { folder, count: done.size, projects: data.ui.projects.length };
}
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
function readSnapshot(folder, mime) {
  const src = path.join(folder, "manifest.json");
  ok(
    fs.existsSync(src) && fs.existsSync(path.join(folder, "manifest.sha256")),
    "请选择含 manifest.json 的工作台备份文件夹",
  );
  ok(fs.statSync(src).size < 128 * 1024 * 1024, "备份清单过大");
  const raw = fs.readFileSync(src);
  ok(
    hash(raw) ===
      fs.readFileSync(path.join(folder, "manifest.sha256"), "utf8").trim(),
    "清单校验失败，已停止恢复",
  );
  const data = clean(JSON.parse(raw.toString("utf8")));
  const { ui, assets, tasks } = data;
  ok(
    data.format === "aistudio/1.5" &&
      Array.isArray(ui?.projects) &&
      Array.isArray(assets) &&
      Array.isArray(tasks),
    "不支持的备份版本",
  );
  const ids = new Set();
  function validateId(id) {
    ok(uuid.test(id) && !ids.has(id), "备份编号不正确");
    ids.add(id);
  }
  const refs = new Set();
  for (const f of assets) {
    validateId(f.id);
    refs.add(f.id);
    ok(
      (f.width == null && f.height == null) ||
        [f.width, f.height].every((n) => Number.isSafeInteger(n) && n > 0),
      "无效的图片尺寸",
    );
    ok(
      f.labels == null ||
        (Array.isArray(f.labels) &&
          f.labels.every((k) => typeof k === "string")),
      "无效的素材标签",
    );
    ok(
      /^[0-9a-f]{64}$/.test(f.hash) &&
        Object.hasOwn(mime, f.ext) &&
        mime[f.ext].startsWith(f.type + "/") &&
        typeof f.name === "string" &&
        Number.isSafeInteger(f.bytes) &&
        f.bytes > 0,
      "无效的素材记录",
    );
  }
  const draft = (d) => {
    ok(
      ["image", "video"].includes(d?.type) &&
        typeof d.prompt === "string" &&
        Array.isArray(d.refs) &&
        d.refs.every((x) => refs.has(x)),
      "备份内有无效的草稿引用",
    );
    for (const k of ["mode", "ratio", "model", "shape", "size", "resolution"])
      ok(
        d[k] == null || (typeof d[k] === "string" && /^[\w.\/:-]*$/.test(d[k])),
        "备份参数格式不正确",
      );
    for (const k of ["seconds", "count"])
      ok(d[k] == null || Number.isFinite(d[k]), "无效的生成参数");
  };
  for (const p of ui.projects) {
    validateId(p.id);
    ok(
      ["chat", "canvas"].includes(p.mode) &&
        typeof p.name === "string" &&
        Array.isArray(p.nodes) &&
        [p.x, p.y, p.z].every(Number.isFinite),
      "无效的项目记录",
    );
    if (p.draft) draft(p.draft);
    if (p.backup) draft(p.backup);
    for (const n of p.nodes) {
      validateId(n.id);
      ok(
        [n.x, n.y].every(Number.isFinite) &&
          (n.asset ? refs.has(n.asset) : Number.isInteger(n.order)),
        "画布记录不完整",
      );
      if (!n.asset) draft(n.d);
    }
  }
  for (const t of tasks) {
    validateId(t.id);
    draft(t.d);
    ok(
      (!t.result || refs.has(t.result)) &&
        (!t.remote || /^[\w-]+$/.test(t.remote)) &&
        (t.progress == null || Number.isFinite(t.progress)),
      "无效的任务记录",
    );
  }
  for (const c of ui.products || []) {
    validateId(c.id);
    ok(
      c.media.every((k) => refs.has(k)) &&
        (!c.main || c.media.includes(c.main)),
      "商品参考缺失",
    );
  }
  for (const fav of ui.favorites || []) validateId(fav.id);
  ok(
    (data.single &&
      ui.projects.length === 1 &&
      ui.projects[0].mode === "canvas") ||
      ["chat", "canvas"].every((k) =>
        ui.projects.some((p) => p.id === ui.current[k] && p.mode === k),
      ),
    "项目清单缺失",
  );
  return data;
}

function mergeState(current, incoming) {
  const { ui, assets, tasks } = current;
  const fresh =
    !incoming.single &&
    !assets.length &&
    !tasks.length &&
    !ui.products?.length &&
    !ui.favorites?.length &&
    ui.projects.length <= 2 &&
    ui.projects.every(
      (p) =>
        !p.nodes.length &&
        !p.draft?.refs?.length &&
        !p.draft?.prompt &&
        !p.backup &&
        ["新对话", "新画布"].includes(p.name),
    );
  const mapped = new Map();
  if (!fresh) {
    const remap = (x) => mapped.set(x.id, crypto.randomUUID());
    incoming.assets.forEach(remap);
    incoming.tasks.forEach(remap);
    for (const p of incoming.ui.projects) {
      remap(p);
      p.nodes.forEach(remap);
    }
    incoming.ui.products?.forEach(remap);
    incoming.ui.favorites?.forEach(remap);
  }
  const swap = (v) =>
    Array.isArray(v)
      ? v.map(swap)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v).map(([k, x]) => [
              mapped.get(k) || k,
              [
                "name",
                "prompt",
                "text",
                "remote",
                "note",
                "sku",
                "model",
                "spec",
                "pack",
                "points",
                "forbid",
              ].includes(k)
                ? x
                : swap(x),
            ]),
          )
        : mapped.get(v) || v;
  const copy = swap(incoming);
  for (const t of copy.tasks) {
    if (
      [
        "准备素材",
        "准备提交",
        "正在提交",
        "生成中",
        "排队中",
        "下载中",
        "待查询",
        "下载中断",
      ].includes(t.status)
    ) {
      t.status = "已归档";
      t.notice = "由备份恢复，未重新提交。请在原站点核对。";
    }
  }
  for (const p of copy.ui.projects) {
    p.agent = false;
    delete p.plan;
    if (!fresh) p.name += " · 恢复";
    if (!["blocked", "private", "cosFirst"].includes(p.uploadPolicy))
      p.uploadPolicy = "unselected";
  }
  if (fresh) return { ui: copy.ui, assets: copy.assets, tasks: copy.tasks };
  const merged = {
    ...ui,
    projects: [...copy.ui.projects, ...ui.projects],
    favorites: [...(ui.favorites || []), ...(copy.ui.favorites || [])],
    products: [...(ui.products || []), ...(copy.ui.products || [])],
    usage: { ...ui.usage, ...copy.ui.usage },
    templates: [...(ui.templates || []), ...(copy.ui.templates || [])],
  };
  return {
    ui: merged,
    assets: [...copy.assets, ...assets],
    tasks: [...tasks, ...copy.tasks],
  };
}
async function restoreFolder(
  folder,
  data,
  current,
  media,
  root,
  commit,
  report = () => {},
) {
  const dir = path.join(folder, "media");
  ok(
    !fs.lstatSync(dir).isSymbolicLink(),
    "请选择本机完整备份，不能使用符号链接",
  );
  const written = [],
    shared = new Map(),
    restored = mergeState(current, data);
  try {
    for (const [i, f] of restored.assets
      .slice(0, data.assets.length)
      .entries()) {
      const file = path.join(dir, f.hash),
        key = f.hash + "." + f.ext;
      const stat = await fs.promises.lstat(file);
      ok(stat.isFile() && stat.size === f.bytes, "备份文件不完整，已停止恢复");
      if (!shared.has(key)) {
        ok((await digestFile(file)) === f.hash, "原件内容校验失败，请检查备份");
        const old = current.assets.find(
          (x) =>
            x.hash === f.hash &&
            x.ext === f.ext &&
            fs.existsSync(media.filename(x)),
        );
        if (old && (await digestFile(media.filename(old))) === f.hash)
          shared.set(key, onDisk(old));
        else {
          const leaf = crypto.randomUUID() + "." + f.ext;
          const dest = path.join(root, leaf);
          await fs.promises.copyFile(file, dest, fs.constants.COPYFILE_EXCL);
          written.push(dest);
          ok((await digestFile(dest)) === f.hash, "写入后校验失败");
          shared.set(key, leaf);
        }
      }
      f.blob = shared.get(key);
      f.modifiedOnDisk = fs.statSync(media.filename(f)).mtimeMs;
      report(i + 1, data.assets.length);
    }
    commit(restored);
    return restored;
  } catch (e) {
    for (const file of written) {
      try {
        fs.unlinkSync(file);
      } catch {}
    }
    if (e.code === "ENOENT") throw Error("备份中缺少原件，本机项目未更改");
    throw e;
  }
}
module.exports = {
  store,
  hash,
  clean,
  exportFolder,
  readSnapshot,
  restoreFolder,
  mergeState,
};
