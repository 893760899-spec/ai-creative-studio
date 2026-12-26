const fs = require("node:fs"),
  path = require("node:path"),
  { randomUUID } = require("node:crypto");
const valid = (v, msg = "项目目录不安全，已停止清理") => {
  if (!v) throw Error(msg);
};
const key = (x) => path.resolve(x).toLowerCase();
function inspect(file) {
  const absolute = path.resolve(file),
    base = path.parse(absolute).root;
  let current = base,
    stat;
  for (const part of absolute.slice(base.length).split(path.sep)) {
    if (!part) continue;
    current = path.join(current, part);
    try {
      stat = fs.lstatSync(current);
    } catch (e) {
      if (e.code === "ENOENT") return;
      throw e;
    }
    valid(
      !stat.isSymbolicLink() &&
        key(fs.realpathSync.native(current)) === key(current),
    );
  }
  return stat;
}
function inside(base, file) {
  const rel = path.relative(base, file);
  valid(
    rel &&
      !path.isAbsolute(rel) &&
      !rel
        .split(path.sep)
        .some((x) => x === ".." || x === "." || /[<>:"|?*\\/\0]|[. ]$/.test(x)),
  );
}
function mentions(obj, id) {
  return JSON.stringify(obj).includes('"' + id + '"');
}
function cleanup({
  pid,
  ui,
  assets,
  tasks,
  folders,
  root,
  filename,
  outputs = [],
  lastExport,
  videoRoot,
  commit,
}) {
  valid(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(pid));
  const project = ui.projects.find((p) => p.id === pid);
  valid(
    project && ui.projects.filter((p) => p.id === pid).length === 1,
    "项目已变化，请重新打开",
  );
  const others = ui.projects.filter((p) => p !== project),
    remaining = tasks.filter((t) => t.project !== pid),
    mine = tasks.filter((t) => t.project === pid);
  // An older clone can refer to a source task ID as its adopted version.
  for (const t of mine) {
    const owner = others.find((p) => mentions(p, t.id));
    if (owner && t.result)
      remaining.push({
        id: t.id,
        project: owner.id,
        result: t.result,
        d: t.d,
        created: t.created,
        version: t.version,
        status: "已完成",
        modified: t.modified,
      });
  }
  const refs = JSON.stringify([
      { ...ui, projects: others, usage: undefined },
      remaining,
    ]),
    own = JSON.stringify([project, mine]);
  const gone = [],
    rest = [],
    shared = new Set();
  for (const f of assets) {
    const owned =
      f.project === pid || (!f.project && mine.some((t) => t.result === f.id));
    if (owned && !refs.includes('"' + f.id + '"')) gone.push(f);
    else {
      rest.push(f);
      if (owned || own.includes('"' + f.id + '"')) shared.add(f.id);
    }
  }
  const kept = new Set(rest.map((f) => key(filename(f))));
  const hashes = new Set(rest.map((f) => f.hash)),
    files = new Map(),
    dirs = new Map();
  const add = (base, file) => {
    inside(base, file);
    if (kept.has(key(file))) return;
    const st = inspect(file);
    if (!st) return;
    valid(st.isFile());
    files.set(key(file), file);
  };
  const folder = folders[pid];
  if (folder) {
    valid(
      /^[\p{L}\p{N}_ -]{1,45}_[a-f0-9]{8}$/u.test(folder) &&
        [pid.slice(0, 8), pid.slice(-8)].includes(folder.slice(-8)),
    );
    valid(
      !Object.entries(folders).some(
        ([id, name]) =>
          id !== pid && String(name).toLowerCase() === folder.toLowerCase(),
      ),
    );
  }
  const roots = [path.join(root, pid)];
  if (folder) roots.push(path.join(root, "projects", folder));
  for (const f of gone) {
    const file = filename(f);
    inside(root, file);
    valid(
      roots.some((r) => key(file).startsWith(key(r) + path.sep)) ||
        /^[a-f0-9-]{36}\.\w+$/i.test(path.relative(root, file)) ||
        kept.has(key(file)),
      "文件归属不明确，已停止清理",
    );
    if (kept.has(key(file))) shared.add(f.id);
    add(root, file);
    if (/^[a-f0-9]{64}$/.test(f.hash) && !hashes.has(f.hash))
      add(root, path.join(root, "thumbs", f.hash + ".png"));
  }
  function walk(dir) {
    inside(root, dir);
    const st = inspect(dir);
    if (!st) return;
    valid(st.isDirectory());
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      valid(!entry.isSymbolicLink());
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else add(root, file);
    }
    dirs.set(key(dir), dir);
  }
  roots.forEach(walk);
  // Outside media, only files recorded by the app under an exact project root qualify.
  // 1.8.1 only recorded the last batch directory and optional video copies.
  // Require both the app's original path and a matching asset digest.
  const registered = new Set(outputs.map((o) => key(o.file)));
  function recognize(base, file, hashes) {
    if (registered.has(key(file))) return;
    const st = inspect(file);
    if (!st?.isFile() || st.size > 512 * 1024 * 1024) return;
    if (
      hashes &&
      !hashes.has(
        require("node:crypto")
          .createHash("sha256")
          .update(fs.readFileSync(file))
          .digest("hex"),
      )
    )
      return;
    outputs.push({ file, base, size: st.size, time: st.mtimeMs });
  }
  if (folder && videoRoot && path.isAbsolute(videoRoot)) {
    for (const t of mine) {
      const f = gone.find((x) => x.id === t.result);
      if (f?.hash && f.type === "video" && t.saved) {
        const file = path.join(
          videoRoot,
          "projects",
          folder,
          "videos",
          path.basename(filename(f)),
        );
        if (t.saved === file) recognize(videoRoot, file, new Set([f.hash]));
      }
    }
  }
  if (
    folder &&
    lastExport &&
    path.isAbsolute(lastExport) &&
    /^采用版-[a-z0-9]{6}$/i.test(path.basename(lastExport))
  ) {
    const base = path.resolve(lastExport, "../../../..");
    if (
      lastExport ===
        path.join(
          base,
          "projects",
          folder,
          "exports",
          path.basename(lastExport),
        ) &&
      inspect(lastExport)?.isDirectory()
    ) {
      const list = path.join(lastExport, "镜头清单.txt"),
        csv = path.join(lastExport, "镜头清单.csv");
      const validList = (f) => {
        const st = inspect(f);
        return (
          st?.isFile() &&
          st.size < 8000000 &&
          fs
            .readFileSync(f, "utf8")
            .startsWith(
              f === list
                ? "\uFEFF文件名\t秒\t口播台词\t提示词"
                : '\uFEFF"文件名","秒","口播台词","提示词"',
            )
        );
      };
      if (validList(list) && validList(csv)) {
        const body = fs.readFileSync(list, "utf8"),
          digests = new Set(
            assets
              .filter(
                (x) => x.project === pid || mine.some((t) => t.result === x.id),
              )
              .map((f) => f.hash),
          );
        for (const name of fs.readdirSync(lastExport))
          if (
            /^\d+_.+\.(mp4|jpg|jpeg|webp|png)$/i.test(name) &&
            body.includes("\n" + name + "\t")
          )
            recognize(base, path.join(lastExport, name), digests);
        recognize(base, list);
        recognize(base, csv);
      }
    }
  }
  for (const item of outputs) {
    valid(folder && path.isAbsolute(item.base) && path.isAbsolute(item.file));
    const base = path.join(item.base, "projects", folder);
    inside(base, item.file);
    const rel = path.relative(base, item.file).split(path.sep);
    valid(
      (rel.length === 2 && rel[0] === "videos" && /\.mp4$/i.test(rel[1])) ||
        (rel.length === 3 &&
          rel[0] === "exports" &&
          /^采用版-[a-z0-9]{6}$/i.test(rel[1])),
    );
    const st = inspect(item.file);
    if (
      st &&
      (!st.isFile() || st.size !== item.size || st.mtimeMs !== item.time)
    ) {
      shared.add(item.file);
      continue;
    }
    add(base, item.file);
    for (
      let d = path.dirname(item.file);
      key(d) !== key(base);
      d = path.dirname(d)
    )
      dirs.set(key(d), d);
    dirs.set(key(base), base);
  }
  const staged = [];
  try {
    for (const file of files.values()) {
      valid(inspect(file)?.isFile());
      const tmp = path.join(path.dirname(file), randomUUID() + ".delete");
      fs.renameSync(file, tmp);
      staged.push([file, tmp]);
    }
    const nextFolders = { ...folders };
    delete nextFolders[pid];
    commit({
      assets: rest,
      tasks: remaining,
      projectFolders: nextFolders,
      uploads: {},
      ["lastExport." + pid]: null,
      ["outputs." + pid]: [],
    });
  } catch (err) {
    for (const [file, tmp] of staged.reverse()) fs.renameSync(tmp, file);
    throw err;
  }
  let count = 0,
    failed = 0;
  for (const [, tmp] of staged) {
    try {
      valid(inspect(tmp)?.isFile());
      fs.unlinkSync(tmp);
      count++;
    } catch {
      failed++;
    }
  }
  for (const dir of [...dirs.values()].sort((a, b) => b.length - a.length)) {
    try {
      if (inspect(dir)?.isDirectory()) fs.rmdirSync(dir);
    } catch (e) {
      if (e.code !== "ENOTEMPTY" && e.code !== "ENOENT") failed++;
    }
  }
  return { count, shared: shared.size, failed };
}
module.exports = cleanup;
