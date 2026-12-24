// Run offline with node --test test-*.cjs
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const uuid = require("node:crypto").randomUUID;
const api = require("./app/api"),
  { services, endpoint } = require("./app/services"),
  secure = require("./app/vault"),
  catalog = require("./app/catalog");
const mime = { mp4: "video/mp4" };
const cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s),
  decryptString: (b) => b.toString(),
};
const rootFor = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aistudio-tests-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  return dir;
};
function blank() {
  const ui = {
    current: {},
    projects: [],
    favorites: [],
    products: [],
    templates: [],
  };
  for (const mode of ["chat", "canvas"]) {
    const id = uuid();
    ui.projects.push({
      id,
      name: mode === "chat" ? "新对话" : "新画布",
      mode,
      x: 0,
      y: 0,
      z: 1,
      nodes: [],
      uploadPolicy: "public",
    });
    ui.current[mode] = id;
  }
  return { ui, assets: [], tasks: [] };
}
const file = () => ({
  type: "video",
  id: uuid(),
  ext: "mp4",
  name: "场景片段.mp4",
});
function fixture(t) {
  const dir = rootFor(t),
    data = blank(),
    media = secure.store(dir, () => data.assets, {});
  const add = (s) => {
    const f = file();
    media.save(f, Buffer.from(s));
    data.assets.push(f);
    return f;
  };
  return { dir, data, media, add };
}
test("site base URLs normalize and reject userinfo and credentials", () => {
  assert.equal(endpoint("https://a.test:8443/"), "https://a.test:8443/v1");
  assert.equal(
    endpoint("https://b.test/x/v1/images/edits/"),
    "https://b.test/x/v1",
  );
  for (const b of [
    "http://a.test",
    "https://id@a.test",
    "https://a.test/v1?k=secret",
    "https://a.test/#test",
    "https://a.test/ xyz",
  ])
    assert.throws(() => endpoint(b));
});
test("legacy vault, independent site routing, verified custom models, task locks and deletion", async (t) => {
  const calls = [];
  t.mock.method(api, "request", async (k, p, b, base) => {
    calls.push([k, p, base]);
    return { data: [{ id: "custom/one" }] };
  });
  let saved,
    busy = false;
  const s = services(
    null,
    {
      video: {
        models: api.models.video,
        verified: 1,
        secret: Buffer.from("fixture_v").toString("base64"),
      },
    },
    cipher,
    (row) => (saved = row),
    () => busy,
  );
  await s.change({ action: "new", name: "备用", base: "https://b.test" });
  const site = saved.list[1].id;
  const req = { site, kind: "image", value: "fixture_p", custom: "custom/one" };
  await assert.rejects(s.change({ ...req, custom: "no-access" }), /模型列表/);
  assert.equal(saved.list[1].keys.image, undefined);
  await s.change(req);
  assert.deepEqual(calls.at(-1), ["fixture_p", "/models", "https://b.test/v1"]);
  assert.equal(s.route("image").id, site);
  assert.equal(s.route("video").id, "original");
  assert.equal(s.key("video"), "fixture_v");
  assert.equal(s.key("image"), "fixture_p");
  assert(!JSON.stringify(s.publicInfo()).includes('"secret"'));
  await assert.rejects(
    s.change({ action: "edit", name: "备用", site, base: "https://c.test" }),
    /移除/,
  );
  busy = true;
  await assert.rejects(s.change({ site, action: "remove" }), /未完成/);
  busy = false;
  await s.change({ site, action: "remove" });
  assert.throws(() => s.route("image", site), /不会转发/);
  assert.equal(s.route("video").base, api.base);
});
test("model discovery, image editing and video creation use only their selected base", async (t) => {
  const calls = [];
  const respond = async (u, opts) => {
    calls.push([u, opts.method, opts.redirect, opts.headers.Authorization]);
    return Response.json({ data: [] });
  };
  t.mock.method(globalThis, "fetch", respond);
  t.mock.method(require("./app/hosts"), "systemFetch", respond);
  const base = "https://svc.test/bridge/v1";
  await api.request("test_video", "/models", undefined, base);
  await api.request(
    "test_image",
    "/images/edits",
    { contentType: "multipart/form-data", data: Buffer.alloc(1) },
    base,
  );
  await api.request("test_video", "/videos", { model: "demo" }, base);
  assert.deepEqual(calls, [
    [base + "/models", "GET", "error", "Bearer test_video"],
    [base + "/images/edits", "POST", "error", "Bearer test_image"],
    [base + "/videos", "POST", "error", "Bearer test_video"],
  ]);
});
test("product variables must be supplied and the master reference must remain attached", () => {
  const product = {
    name: "示例商品",
    sku: "A01",
    spec: "500g",
    template: "{{商品编码}} {{规格}} {{构图}}",
    main: uuid(),
    frame: "柔光侧拍",
  };
  const d = {
    prompt: catalog.expand(product.template, product),
    product,
    refs: [product.main],
  };
  assert.equal(d.prompt, "A01 500g 柔光侧拍");
  catalog.validateTemplate(d);
  assert.throws(() => catalog.validateTemplate({ ...d, refs: [] }), /主参考/);
  assert.throws(
    () => catalog.expand(product.template, { ...product, frame: "" }),
    /构图/,
  );
  assert.throws(
    () => catalog.validateTemplate({ ...d, prompt: "{{商品名}}" }),
    /模板变量/,
  );
});
test("duplicate originals share a file while imports can be removed independently", (t) => {
  const { add, media, data } = fixture(t);
  const a = add("clip1"),
    b = add("clip1"),
    c = add("clip2");
  assert.equal(media.filename(a), media.filename(b));
  assert.notEqual(media.filename(a), media.filename(c));
  media.remove(a);
  data.assets.shift();
  assert.equal(fs.readFileSync(media.filename(b), "utf8"), "clip1");
  media.remove(b);
  assert(!fs.existsSync(media.filename(b)));
  assert(fs.existsSync(media.filename(c)));
});
test("old duplicate consolidation is reversible on database failure", (t) => {
  const { media, data, add } = fixture(t),
    a = add("original"),
    b = file();
  fs.writeFileSync(media.filename(b), "original");
  data.assets.push(b);
  const prior = media.filename(b);
  assert.throws(() =>
    media.fold(() => {
      throw Error("database");
    }),
  );
  assert.equal(media.filename(b), prior);
  assert(fs.existsSync(prior));
  assert.equal(media.fold(() => {}).count, 1);
  assert.equal(media.filename(a), media.filename(b));
  assert(!fs.existsSync(prior));
});

test("backup to an empty profile preserves history, logins excluded, merging remaps associations", async (t) => {
  const { data, media, dir, add } = fixture(t);
  const f = add("clip");
  add("clip");
  f.url = "temporarily_sensitive";
  f.until = 111;
  data.ui.favorites.push({ id: uuid(), text: "冬日" });
  data.ui.templates.push({ version: 2, template: "{{构图}}" });
  const p = data.ui.projects[1],
    d = {
      prompt: "镜头",
      refs: [f.id],
      type: "video",
      aliases: { [f.id]: "视频" },
    },
    id = uuid();
  const result = add("rendered");
  p.nodes.push({ id: uuid(), x: 10, y: 30, order: 1, d, adopt: id });
  data.tasks.push({
    id,
    d,
    result: result.id,
    status: "已完成",
    project: p.id,
    providerBase: "temporarily_sensitive",
  });
  data.tasks.push({ id: uuid(), d, status: "生成中", project: p.id });
  data.ui.products.push({
    id: uuid(),
    media: [f.id],
    main: f.id,
    sku: "C01",
    spec: "450ml",
  });
  const { folder, count } = await secure.exportFolder(
    dir,
    {
      ...data,
      config: { secret: "temporarily_sensitive" },
      cos: { secretKey: "temporarily_sensitive" },
    },
    media,
  );
  assert.equal(count, 2);
  assert(
    !fs
      .readFileSync(path.join(folder, "manifest.json"), "utf8")
      .includes("temporarily_sensitive"),
  );
  const snap = secure.readSnapshot(folder, mime),
    fresh = fixture(t);
  const restored = await secure.restoreFolder(
    folder,
    snap,
    fresh.data,
    fresh.media,
    fresh.dir,
    () => {},
  );
  assert.equal(restored.tasks[1].status, "已归档");
  assert.equal(restored.ui.projects[1].nodes[0].adopt, restored.tasks[0].id);
  assert.equal(restored.tasks[0].result, result.id);
  assert.equal(restored.ui.templates[0].version, 2);
  assert.equal(restored.ui.favorites[0].text, "冬日");
  const merged = await secure.restoreFolder(
    folder,
    snap,
    restored,
    fresh.media,
    fresh.dir,
    () => {},
  );
  assert.equal(merged.ui.projects.length, 4);
  assert.notEqual(merged.ui.projects[1].id, p.id);
  assert.equal(merged.ui.projects[1].nodes[0].adopt, merged.tasks[2].id);
  assert.equal(merged.tasks[2].d.aliases[merged.assets[0].id], "视频");
  assert.equal(merged.ui.products[1].main, merged.assets[0].id);
  assert.equal(merged.assets[0].blob, merged.assets[3].blob);
});
test("a damaged backup or an aborted restore never overwrites existing work", async (t) => {
  const { media, dir, data, add } = fixture(t);
  add("testA");
  const b = add("testB");
  const result = await secure.exportFolder(dir, data, media),
    folder = result.folder;
  const fresh = fixture(t);
  const old = fresh.add("existing");
  const restore = () =>
    secure.restoreFolder(
      folder,
      secure.readSnapshot(folder, mime),
      fresh.data,
      fresh.media,
      fresh.dir,
      () => {
        throw Error("aborted");
      },
    );
  const before = fs.readdirSync(fresh.dir);
  await assert.rejects(restore(), /aborted/);
  assert.deepEqual(fs.readdirSync(fresh.dir), before);
  fs.writeFileSync(path.join(folder, "media", b.hash), "testC");
  await assert.rejects(restore(), /校验失败/);
  assert.deepEqual(fs.readdirSync(fresh.dir), before);
  assert.equal(fs.readFileSync(fresh.media.filename(old), "utf8"), "existing");
  fs.appendFileSync(path.join(folder, "manifest.json"), " ");
  assert.throws(() => secure.readSnapshot(folder, mime), /清单校验失败/);
});
