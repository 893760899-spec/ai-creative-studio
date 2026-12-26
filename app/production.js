const fs = require("fs"),
  path = require("path"),
  crypto = require("crypto"),
  cp = require("child_process");
const check = (ok, msg) => {
  if (!ok) throw Error(msg);
};
function reason(msg) {
  const m = String(msg || "");
  return /policy|sensitive|moderation|unsafe|审核|违规|filter/i.test(m)
    ? "审核未通过，请核对素材授权和提示词"
    : /quota|balance|credit|余额/i.test(m)
      ? "账户余额或额度不足"
      : /limit|429/i.test(m)
        ? "请求过快，请降低并发后重试"
        : "上游生成失败，请核对平台记录";
}
function uploader({ get, put, filename, publish, mime }) {
  const inflight = new Map();
  return async (f, t, i, key, base) => {
    const data = fs.readFileSync(filename(f)),
      hash = crypto.createHash("sha256").update(data).digest("hex");
    const id = crypto
      .createHash("sha256")
      .update(
        JSON.stringify([
          base,
          t.account,
          t.providerId,
          get("cos", null),
          f.type,
          t.channel,
          "verified-url-181",
          f.ext,
          hash,
          get("providers", null),
        ]),
      )
      .digest("hex");
    const hit = get("uploads", {})[id];
    if (hit?.until > Date.now() + 60000) return { ...f, ...hit };
    if (!inflight.has(id))
      inflight.set(
        id,
        (async () => {
          check(!t.cancelled, "已取消");
          const out = await publish(f, t, i, t.channel);
          const entry = {
            until: out.until,
            url: out.url,
            site: out.site,
          };
          const cache = Object.fromEntries(
            Object.entries(get("uploads", {})).filter(
              ([, x]) => x.until > Date.now(),
            ),
          );
          if (t.channel !== "cosFirst" || out.site === "COS") cache[id] = entry;
          put("uploads", cache);
          return entry;
        })().finally(() => inflight.delete(id)),
      );
    return { ...f, ...(await inflight.get(id)) };
  };
}
function inspect(file) {
  const r = cp.spawnSync(
    "ffprobe",
    ["-v", "error", "-show_streams", "-show_format", "-of", "json", file],
    { windowsHide: true, encoding: "utf8", timeout: 20000 },
  );
  check(!r.error, "需要本机 ffprobe，请确认已安装且能在 PATH 中找到");
  check(!r.status, "无法读取媒体，请检查格式或文件是否损坏");
  const j = JSON.parse(r.stdout),
    v = j.streams.find((s) => s.codec_type === "video");
  return {
    v,
    streams: j.streams,
    duration: +j.format.duration,
    size: +j.format.size,
    format: j.format.format_name,
  };
}
function probe(file, f) {
  const { v, streams, duration, size, format } = inspect(file),
    issues = [];
  if (size > 100000000) issues.push("体积超过 100 MB");
  if (
    f.type !== "audio" &&
    (!v ||
      Math.min(v.width, v.height) < 128 ||
      Math.max(v.width, v.height) > 4096)
  )
    issues.push("边长须为 128–4096 像素");
  if (f.type !== "image" && (!(duration > 0) || duration > 30.05))
    issues.push("音视频时长须在 0–30 秒内");
  if (f.type === "video" && (!/mov|mp4/.test(format) || !v))
    issues.push("视频应为 MP4 / MOV");
  if (f.type === "audio" && !streams.some((x) => x.codec_type === "audio"))
    issues.push("缺少音轨");
  if (f.type === "image" && !["mjpeg", "png", "webp"].includes(v?.codec_name))
    issues.push("图片应为 JPEG / PNG / WebP");
  return {
    id: f.id,
    name: f.name,
    issues,
    width: v?.width,
    height: v?.height,
    size,
    duration,
  };
}
function ff(args) {
  return new Promise((resolve, reject) =>
    cp.execFile(
      "ffmpeg",
      ["-nostdin", "-v", "error", ...args],
      {
        windowsHide: true,
        encoding: "buffer",
        maxBuffer: 90000000,
        timeout: 600000,
      },
      (e, out, err) =>
        e
          ? reject(
              Error(
                "ffmpeg 处理失败，请检查安装和媒体参数 " +
                  String(err).slice(-260),
              ),
            )
          : resolve(out),
    ),
  );
}
async function frame(file, time) {
  const { duration } = inspect(file);
  check(
    time === "tail" || (Number.isFinite(time) && time >= 0 && time < duration),
    "指定时间已超出视频",
  );
  return ff([
    ...(time === "tail" ? ["-sseof", "-0.5"] : ["-ss", String(time)]),
    "-i",
    file,
    ...(time === "tail" ? ["-vf", "reverse"] : []),
    "-frames:v",
    "1",
    "-f",
    "image2pipe",
    "-vcodec",
    "png",
    "pipe:1",
  ]);
}
async function compress(file, root) {
  const dest = path.join(root, crypto.randomUUID() + ".mp4");
  try {
    await ff([
      "-i",
      file,
      "-t",
      "30",
      "-vf",
      "scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2",
      "-c:v",
      "libx264",
      "-crf",
      "25",
      "-maxrate",
      "8M",
      "-bufsize",
      "16M",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      dest,
    ]);
    return fs.readFileSync(dest);
  } finally {
    fs.rmSync(dest, { force: true });
  }
}
function ordered(p, tasks, asset, filename) {
  const rows = [];
  for (const n of p.nodes
    .filter((n) => n.d && n.adopt && !n.note)
    .sort((a, b) => (a.lane ?? 0) - (b.lane ?? 0) || a.order - b.order)) {
    const t = tasks.find(
        (t) =>
          t.id === n.adopt &&
          ((t.node === n.id && t.project === p.id) || t.id === n.origin),
      ),
      f = asset(t?.result);
    check(f && !f.trash, "采用版缺失，请检查镜头 " + n.order);
    rows.push({
      file: filename(f),
      ext: f.ext,
      name: n.title || "镜" + n.order,
      seconds: t.d.seconds,
      voice:
        n.voiceover ||
        n.dialogue ||
        t.d.voiceover ||
        t.d.prompt.match(/(?:口播|台词|对白)[：:]\s*([^\n]+)/)?.[1] ||
        "",
      prompt: t.d.prompt,
    });
  }
  check(rows.length, "尚未采纳任何镜头");
  return rows;
}
function exportShots(rows, dir, written = []) {
  const data = [["文件名", "秒", "口播台词", "提示词"]];
  rows.forEach((r, i) => {
    const name =
      String(i + 1).padStart(2, "0") +
      "_" +
      r.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 70) +
      "." +
      r.ext;
    fs.copyFileSync(r.file, path.join(dir, name), fs.constants.COPYFILE_EXCL);
    written.push(path.join(dir, name));
    data.push([
      name,
      r.ext === "mp4" ? inspect(r.file).duration.toFixed(3) : r.seconds,
      r.voice,
      r.prompt,
    ]);
  });
  const quote = (s) =>
    '"' +
    String(s ?? "")
      .replace(/^\s*[=+@-]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  for (const ext of ["txt", "csv"]) {
    fs.writeFileSync(
      path.join(dir, "镜头清单." + ext),
      "\uFEFF" +
        data
          .map((row) =>
            ext === "txt" ? row.join("\t") : row.map(quote).join(","),
          )
          .join("\r\n"),
      { flag: "wx" },
    );
    written.push(path.join(dir, "镜头清单." + ext));
  }
  return rows.length;
}
async function rough(rows, dir) {
  const files = rows.filter((r) => r.ext === "mp4");
  check(files.length, "没有定稿视频");
  const specs = files.map((r) => inspect(r.file));
  check(
    new Set(
      specs.map((j) =>
        JSON.stringify(
          j.streams.map((s) => [
            s.codec_name,
            s.width,
            s.height,
            s.pix_fmt,
            s.time_base,
            s.sample_rate,
            s.channels,
          ]),
        ),
      ),
    ).size === 1,
    "无损拼接需要一致的编码、分辨率、时基和音轨，请先统一参数",
  );
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, "粗剪-" + Date.now() + ".mp4"),
    lst = dest + ".txt";
  fs.writeFileSync(
    lst,
    files
      .map(
        (r) =>
          "file '" +
          r.file.replaceAll("\\", "/").replaceAll("'", "'\\''") +
          "'",
      )
      .join("\n"),
  );
  try {
    await ff([
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      lst,
      "-c",
      "copy",
      "-movflags",
      "+faststart",
      dest,
    ]);
    check(
      Math.abs(
        inspect(dest).duration - specs.reduce((a, b) => a + b.duration, 0),
      ) < 1,
      "拼接时长异常",
    );
    return dest;
  } finally {
    fs.unlinkSync(lst);
  }
}
function unlinkDraft(d, ids) {
  if (!d) return;
  for (const k of ["refs", "paused", "imageRefs", "videoRefs", "pins"])
    if (Array.isArray(d[k])) d[k] = d[k].filter((id) => !ids.includes(id));
  for (const id of ids) if (d.aliases) delete d.aliases[id];
  if (Array.isArray(d.bindings))
    d.bindings = d.bindings.filter((x) => !ids.includes(x.id));
}
function retire(gone, rest, filename, root, commit) {
  const files = new Set();
  for (const f of gone) {
    if (!rest.some((a) => filename(a) === filename(f))) files.add(filename(f));
    if (/^[\da-f]{64}$/.test(f.hash) && !rest.some((a) => a.hash === f.hash))
      files.add(path.join(root, "thumbs", f.hash + ".png"));
  }
  const staged = [];
  try {
    for (const src of files)
      if (fs.existsSync(src)) {
        const tmp = src + "." + crypto.randomUUID() + ".delete";
        fs.renameSync(src, tmp);
        staged.push([src, tmp]);
      }
    commit();
  } catch (e) {
    for (const [src, tmp] of staged.reverse()) fs.renameSync(tmp, src);
    throw e;
  }
  for (const [, tmp] of staged) fs.unlinkSync(tmp);
}
async function zip(a, s, { dialog, win, vault, media, root, mime, transact }) {
  const Zip = require("./jszip.min"),
    tmp = fs.mkdtempSync(path.join(root, "transfer-"));
  try {
    if (a.import) {
      const r = await dialog.showOpenDialog(win, {
        title: "仅导入可信项目包",
        filters: [{ name: "AI Creative Studio项目", extensions: ["zip"] }],
        properties: ["openFile"],
      });
      if (r.canceled) return;
      const z = await Zip.loadAsync(fs.readFileSync(r.filePaths[0]));
      fs.mkdirSync(path.join(tmp, "media"));
      let bytes = 0;
      for (const x of Object.values(z.files)) {
        if (x.dir) continue;
        check(
          /^(manifest\.(json|sha256)|media\/[a-f0-9]{64})$/.test(x.name) &&
            x._data.uncompressedSize <= 512000000 &&
            (bytes += x._data.uncompressedSize) < 2000000000,
          "项目包含无效文件或过大",
        );
        fs.writeFileSync(path.join(tmp, x.name), await x.async("nodebuffer"), {
          flag: "wx",
        });
      }
      const data = vault.readSnapshot(tmp, mime);
      check(data.single && data.ui.projects.length === 1, "需要单项目包");
      return await vault.restoreFolder(tmp, data, s, media, root, transact);
    }
    const pick = await dialog.showSaveDialog(win, {
      defaultPath: "AI Creative Studio项目.zip",
      filters: [{ name: "项目", extensions: ["zip"] }],
    });
    if (pick.canceled) return;
    const p = s.ui.projects.find((p) => p.id === a.project);
    delete p.plan;
    const selected = new Set(
      p.nodes
        .flatMap((n) => [n.adopt, n.previousAdopt, n.origin])
        .filter(Boolean),
    );
    const tasks = s.tasks.filter((t) => selected.has(t.id) && t.result);
    for (const t of tasks) {
      delete t.account;
      delete t.remote;
      delete t.approval;
      delete t.transfer;
      delete t.operation;
      delete t.providerId;
    }
    const results = new Set(
      s.tasks.filter((t) => t.result).map((t) => t.result),
    );
    const refs = new Set([
      ...p.nodes.map((n) => n.asset),
      ...tasks.map((t) => t.result),
    ]);
    for (const d of [
      p.draft,
      p.backup,
      ...p.nodes.map((n) => n.d),
      ...tasks.map((t) => t.d),
    ])
      for (const k of ["refs", "paused", "imageRefs", "videoRefs", "pins"])
        for (const file of d?.[k] || []) refs.add(file);
    p.resources = (p.resources || []).filter(
      (r) =>
        !results.has(r.file) || r.category !== "result" || refs.has(r.file),
    );
    for (const r of p.resources) refs.add(r.file);
    const assets = s.assets.filter((f) => refs.has(f.id));
    const { folder } = await vault.exportFolder(
      tmp,
      {
        single: true,
        ui: { projects: [p], current: { canvas: p.id } },
        tasks,
        assets,
      },
      media,
    );
    vault.readSnapshot(folder, mime);
    const z = new Zip();
    for (const key of [
      "manifest.json",
      "manifest.sha256",
      ...fs.readdirSync(path.join(folder, "media")).map((x) => "media/" + x),
    ])
      z.file(key, fs.readFileSync(path.join(folder, key)));
    await require("stream/promises").pipeline(
      z.generateNodeStream({ streamFiles: true }),
      fs.createWriteStream(pick.filePath, { flags: "wx" }),
    );
    return pick.filePath;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
module.exports = {
  probe,
  compress,
  frame,
  rough,
  ordered,
  exportShots,
  zip,
  retire,
  unlinkDraft,
  reason,
  uploader,
};
