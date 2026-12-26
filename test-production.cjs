const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("fs"),
  path = require("path"),
  os = require("os"),
  api = require("./app/api"),
  p = require("./app/production");
const d = {
  model: "seedance-2.6-flash",
  type: "video",
  ratio: "9:16",
  resolution: "480p",
  seconds: 4,
  mode: "reference",
  prompt: "test",
};
test("Flash 480p and file_id", () => {
  assert.equal(
    api.payload(d, [{ type: "video", file_id: "file-12" }]).content[0].file_id,
    "file-12",
  );
  assert.throws(() => api.payload({ ...d, model: "seedance-2.6" }, []));
});
test("verified SHA256 single-flight, account and expiry", async () => {
  const db = {};
  let calls = 0;
  const upload = p.uploader({
    get: (k, v) => db[k] ?? v,
    put: (k, v) => (db[k] = v),
    filename: () => __filename,
    publish: async () => ({
      site: "COS",
      url: "https://example.invalid/" + ++calls,
      until: Date.now() + 700000,
    }),
  });
  const run = (account) =>
    upload({ type: "video", ext: "mp4" }, { channel: "cosFirst", account });
  await Promise.all([run("a"), run("a")]);
  await run("a");
  assert.equal(calls, 1);
  await run("b");
  assert.equal(calls, 2);
  Object.values(db.uploads).forEach((x) => (x.until = 0));
  await run("b");
  assert.equal(calls, 3);
});
test("rollback, shared file, thumbnails and final purge", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pm-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "original"),
    hash = "a".repeat(64),
    f = { hash };
  fs.mkdirSync(path.join(root, "thumbs"));
  const thumb = path.join(root, "thumbs", hash + ".png");
  for (const x of [file, thumb]) fs.writeFileSync(x, "1");
  const del = (rest, fn) => p.retire([f], rest, () => file, root, fn);
  assert.throws(() =>
    del([], () => {
      throw Error("test");
    }),
  );
  del([f], () => {});
  assert(fs.existsSync(file) && fs.existsSync(thumb));
  del([], () => {});
  assert(!fs.existsSync(file) && !fs.existsSync(thumb));
});
test("lane and approved order", () => {
  const nodes = [1, 2, 3].map((i) => ({
    id: i,
    order: i,
    lane: i === 1 ? 1 : 0,
    d,
    adopt: i,
  }));
  const tasks = nodes.map((n) => ({
    node: n.id,
    project: "a",
    id: n.id,
    result: "v" + n.id,
    d,
  }));
  tasks.push({ ...tasks[0], id: 4, result: null, status: "生成失败" });
  assert.deepEqual(
    p
      .ordered(
        { id: "a", nodes },
        tasks,
        (k) => k && { ext: "mp4", id: k },
        (x) => x.id,
      )
      .map((r) => r.file),
    ["v2", "v3", "v1"],
  );
});
test("Chinese rejection, rate and credit", () => {
  assert.match(p.reason("policy"), /审核/);
  assert.match(p.reason("429"), /并发/);
  assert.match(p.reason("insufficient_balance"), /余额/);
});
test("CLI schema and receipt", () => {
  const r = JSON.parse(
    require("child_process").execFileSync(process.execPath, [
      "app/cli.cjs",
      "schema",
    ]),
  );
  for (const k of ["status", "asset_id", "next_action", "error_code"])
    assert(k in r);
  for (const k of "shot_clone shot_delete node_delete asset_delete cleanup_unadopted shot_batch_update frame_extract task_cancel task_retry_failed project_export_roughcut submit_batch".split(
    " ",
  ))
    assert(r.data.tools.some((t) => t.name === k));
});
