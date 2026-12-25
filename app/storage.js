const fs = require("fs"),
  path = require("path"),
  crypto = require("crypto"),
  os = require("os");
const { execFileSync } = require("child_process");
function allowed(p) {
  return (
    typeof p === "string" &&
    /^[D-Z]:[\\/]/i.test(p) &&
    !p.slice(2).includes(":")
  );
}
function checkDir(p) {
  if (!allowed(p) || !allowed(fs.realpathSync.native(p)))
    throw Error("请选择非 C 盘的本地文件夹，不能通过链接指向 C 盘");
  return p;
}
function secure(p) {
  if (!fs.existsSync(p)) {
    checkDir(path.dirname(p));
    const who = execFileSync(
      path.join(process.env.SystemRoot, "System32", "whoami.exe"),
      ["/user", "/fo", "csv", "/nh"],
      { windowsHide: true, encoding: "utf8" },
    ).match(/S-1-\d+(?:-\d+)+/);
    if (!who) throw Error("不能确认 Windows 用户");
    fs.mkdirSync(p);
    try {
      execFileSync(
        path.join(process.env.SystemRoot, "System32", "icacls.exe"),
        [
          p,
          "/inheritance:r",
          "/grant:r",
          "*" + who[0] + ":(OI)(CI)F",
          "*S-1-5-18:(OI)(CI)F",
        ],
        { windowsHide: true },
      );
    } catch {
      fs.rmdirSync(p);
      throw Error("无法保护工作目录，请选用本机 NTFS 磁盘");
    }
  }
  return checkDir(p);
}
function existingProfile(dir) {
  checkDir(dir);
  if (
    !fs.statSync(dir).isDirectory() ||
    !fs.existsSync(path.join(dir, "studio.db"))
  )
    throw Error("找不到旧版 studio.db，已停止，未创建空项目");
  checkDir(path.join(dir, "studio.db"));
  return dir;
}
function resolveProfile(parent, key, hint) {
  const local = path.join(parent, "AIStudioData-" + key);
  const marker = path.join(local, "profile-link.json");
  if (fs.existsSync(marker))
    return existingProfile(
      JSON.parse(fs.readFileSync(marker, "utf8")).directory,
    );
  if (hint && fs.existsSync(hint)) {
    const prev = fs
      .readFileSync(hint, "utf16le")
      .replace(/^\uFEFF/, "")
      .trim();
    if (prev && allowed(prev)) {
      const previous = path.join(prev, "AIStudioData-" + key);
      const link = path.join(previous, "profile-link.json");
      const source = fs.existsSync(link)
        ? existingProfile(JSON.parse(fs.readFileSync(link, "utf8")).directory)
        : previous;
      if (fs.existsSync(path.join(source, "studio.db"))) {
        existingProfile(source);
        if (path.resolve(source) !== path.resolve(local)) {
          secure(local);
          fs.writeFileSync(marker, JSON.stringify({ directory: source }), {
            flag: "wx",
          });
        }
        return source;
      }
      if (!fs.existsSync(prev)) throw Error("旧版数据盘未连接，请连接后重试");
    }
  }
  return local;
}
function setup(app) {
  if (process.platform !== "win32") return;
  let data = app.isPackaged
    ? app.commandLine.getSwitchValue("user-data-dir")
    : app.getPath("userData");
  if (!allowed(data)) {
    const parent = path.dirname(path.dirname(process.execPath));
    checkDir(parent);
    const key = crypto
      .createHash("sha256")
      .update(os.homedir().toLowerCase())
      .digest("hex")
      .slice(0, 10);
    data = resolveProfile(
      parent,
      key,
      path.join(path.dirname(process.execPath), "previous-parent.txt"),
    );
  }
  secure(data);
  app.setPath("userData", data);
  app.setPath("sessionData", data);
  for (const [k, sub] of [
    ["temp", "Temp"],
    ["crashDumps", "CrashDumps"],
    ["downloads", "成品"],
  ]) {
    const dir = path.join(data, sub);
    fs.mkdirSync(dir, { recursive: true });
    app.setPath(k, checkDir(dir));
  }
  process.env.TEMP = process.env.TMP = app.getPath("temp");
  app.setAppLogsPath(path.join(data, "Logs"));
}
function copyInbox(oldFolder, next) {
  if (!fs.existsSync(oldFolder)) return 0;
  checkDir(oldFolder);
  let count = 0;
  for (const entry of fs.readdirSync(oldFolder, { withFileTypes: true })) {
    if (
      !entry.isFile() ||
      !/\.(png|jpg|jpeg|webp|mp3|mp4|wav|m4a)$/i.test(entry.name)
    )
      continue;
    const src = path.join(oldFolder, entry.name),
      out = path.join(next, entry.name);
    if (fs.existsSync(out)) throw Error("收件箱存在重名文件，已停止切换");
    fs.copyFileSync(src, out, fs.constants.COPYFILE_EXCL);
    if (fs.statSync(src).size !== fs.statSync(out).size)
      throw Error("文件复制不完整，已停止切换");
    count++;
  }
  return count;
}
function snapshotBeforeUpgrade(db, directory, ui) {
  // A consistent SQLite snapshot includes committed WAL records and encrypted settings.
  const snapshot = path.join(directory, "studio-before-1.6.8.db");
  if (ui && ui.reviewVersion !== "1.6.8" && !fs.existsSync(snapshot)) {
    const tmp = snapshot + "." + require("crypto").randomUUID() + ".tmp";
    db.prepare("VACUUM INTO ?").run(tmp);
    fs.renameSync(tmp, snapshot);
  }
}
module.exports = {
  snapshotBeforeUpgrade,
  resolveProfile,
  setup,
  secure,
  allowed,
  checkDir,
  copyInbox,
};
