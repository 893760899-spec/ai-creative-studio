const fs = require("node:fs/promises"),
  path = require("node:path"),
  { execFile } = require("node:child_process"),
  { promisify } = require("node:util"),
  { randomUUID } = require("node:crypto");
const run = promisify(execFile);
module.exports = function covers(root, asset, filename) {
  const pending = new Map(),
    queue = [];
  let active = 0;
  function pump() {
    while (active < 2 && queue.length) {
      const next = queue.shift();
      active++;
      next().finally(() => {
        active--;
        pump();
      });
    }
  }
  async function generate(f, file, dest) {
    const tmp = path.join(root, "thumbs", randomUUID() + ".png");
    try {
      await run(
        "ffmpeg",
        [
          "-nostdin",
          "-loglevel",
          "error",
          "-threads",
          "1",
          "-i",
          file,
          "-frames:v",
          "1",
          "-vf",
          "scale=480:480:force_original_aspect_ratio=decrease",
          "-threads",
          "1",
          tmp,
        ],
        { windowsHide: true, timeout: 20000 },
      );
      if (!asset(f.id) || asset(f.id).hash !== f.hash) throw Error("expired");
      await fs.rename(tmp, dest);
    } finally {
      await fs.rm(tmp, { force: true }).catch(() => {});
    }
  }
  return async (req) => {
    try {
      const u = new URL(req.url),
        f = asset(u.pathname.slice(1));
      if (
        u.hostname !== "thumb" ||
        !f ||
        !/^[a-f0-9]{64}$/.test(f.hash) ||
        !["video", "image"].includes(f.type)
      )
        return new Response(null, { status: 404 });
      const file = filename(f),
        dest = path.join(root, "thumbs", f.hash + ".png");
      await fs.access(file);
      try {
        await fs.access(dest);
      } catch {
        if (!pending.has(dest)) {
          const job = new Promise((ok, fail) =>
            queue.push(() => generate(f, file, dest).then(ok, fail)),
          );
          pending.set(
            dest,
            job.finally(() => pending.delete(dest)),
          );
          pump();
        }
        await pending.get(dest);
      }
      return new Response(await fs.readFile(dest), {
        headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  };
};
