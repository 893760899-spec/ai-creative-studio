const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  Module = require("node:module"),
  hosts = require("./app/hosts");
test("7 images + video, signed PUT/verify + submit, cache, policy, paths and legacy reads", async (ctx) => {
  const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "pm181-"));
  const orig = Module._load,
    real = global.fetch,
    api = require("./app/api"),
    request = api.request;
  ctx.after(() => {
    Module._load = orig;
    global.fetch = real;
    api.request = request;
    fs.rmSync(root, { recursive: true, force: true });
  });
  let fail = "",
    puts = 0,
    reads = 0,
    temp = 0,
    posts = [],
    stored = new Map(),
    prev,
    updates = [];
  global.fetch = () => {
    throw Error("undici forbidden");
  };
  const electron = {
    safeStorage: { decryptString: (b) => b.toString() },
    nativeImage: {
      createFromBuffer: (b) => ({
        isEmpty: () => false,
        getSize: () => ({ width: 640, height: 640 }),
        toPNG: () => b,
      }),
    },
    net: {
      fetch: async (url, o) => {
        const u = new URL(url);
        if (u.hostname.endsWith("myqcloud.com")) {
          if (o.method === "PUT") {
            puts++;
            if (fail === "put") throw Error("net::ERR_TIMED_OUT");
            stored.set(u.pathname, o.body);
            return new Response("");
          }
          reads++;
          return new Response(fail === "get" ? "bad" : stored.get(u.pathname));
        }
        assert.equal(u.hostname, "uguu.se");
        if (o.method === "POST") {
          temp++;
          if (fail === "site") return new Response("", { status: 503 });
          const form = await new Request(url, o).formData();
          prev = form.get("files[]");
          return Response.json({ files: [{ url: "https://uguu.se/x" }] });
        }
        return new Response(prev, { headers: { "content-type": prev.type } });
      },
    },
  };
  Module._load = function (k, ...rest) {
    return k === "electron" ? electron : orig.call(this, k, ...rest);
  };
  const main = require.resolve("./app/main"),
    src = fs.readFileSync(main, "utf8"),
    m = new Module(main, module);
  m.filename = main;
  m.paths = module.paths;
  m._compile(
    src.slice(0, src.indexOf("protocol.registerSchemesAsPrivileged")) +
      'module.exports=(dir,record)=>{root=dir;db=new DatabaseSync(":memory:");db.exec("CREATE TABLE store(name TEXT PRIMARY KEY,data TEXT)");assets=[];tasks=[];media=vault.store(root,()=>assets,nativeImage);win={isDestroyed:()=>false,webContents:{send:()=>record(tasks.at(-1))}};services={route:()=>({id:"original",base:"https://mock.invalid"}),key:()=>"mock",find:()=>({keys:{video:{models:["seedance-2.6-flash"]}}})};return{get,put,run,destination,add,assets,filename,tasks,localStat,db}}',
    main,
  );
  const h = m.exports(root, (t) =>
      updates.push([t.phase, t.status, t.transferStep]),
    ),
    pid = crypto.randomUUID(),
    node = crypto.randomUUID();
  ctx.after(() => h.db.close());
  const policy = (uploadPolicy, cos = true) => {
    h.put("ui", {
      projects: [
        {
          id: pid,
          name: "项目:演示/测试",
          uploadPolicy,
          nodes: [{ id: node, order: 2, title: "镜头|展示" }],
        },
      ],
    });
    h.put("providers", ["Uguu"]);
    h.put(
      "cos",
      cos
        ? Buffer.from(
            JSON.stringify({
              bucket: "demo-1234",
              region: "ap-test",
              secret: "fake",
              id: "abc",
            }),
          ).toString("base64")
        : null,
    );
  };
  policy("cosFirst");
  const refs = Array.from({ length: 8 }, (_, i) =>
    h.add("ref", i === 7 ? "mp4" : "png", Buffer.from("sample" + i), pid),
  );
  api.request = async (k, route, body) => {
    if (route === "/videos") {
      posts.push(body);
      return { id: "mock" };
    }
    return route.endsWith("/content")
      ? Buffer.from("clip")
      : { status: "completed" };
  };
  const submit = async (ids = refs) => {
    const t = {
      id: crypto.randomUUID(),
      project: pid,
      node,
      channel: h.destination(pid, "video", true).kind,
      d: {
        refs: ids,
        model: "seedance-2.6-flash",
        type: "video",
        ratio: "9:16",
        resolution: "480p",
        seconds: 4,
        mode: "reference",
        prompt: "test",
      },
      stamps: ids.map((id, i) =>
        h.localStat(
          h.assets.find((f) => f.id === id),
          i,
          false,
        ),
      ),
    };
    h.tasks.push(t);
    await h.run(t);
    return t;
  };
  const one = await submit();
  assert.equal(one.status, "已完成", one.error);
  assert.deepEqual([puts, reads, temp, posts.length], [8, 8, 0, 1]);
  assert.equal(posts[0].content.length, 8);
  assert.ok(
    posts[0].content.every((x) => x[x.type].url.includes("myqcloud.com")),
  );
  assert.equal(posts[0].content[7].type, "video_url");
  assert.ok(updates.some((x) => x[0] === "上传参考 8/8"));
  assert.equal((await submit()).status, "已完成");
  assert.equal(puts, 8);
  for (const i of [1, 2])
    assert.ok(
      fs.existsSync(
        path.join(
          root,
          "projects",
          "项目_演示_测试_" + pid.slice(0, 8),
          "videos",
          "02-镜头_展示_480p_v" + i + ".mp4",
        ),
      ),
    );
  const old = { id: crypto.randomUUID(), ext: "mp4" };
  fs.writeFileSync(path.join(root, old.id + ".mp4"), "legacy");
  assert.equal(fs.readFileSync(h.filename(old), "utf8"), "legacy");
  assert.throws(() => h.filename({ blob: "projects/../videos/02-bad.mp4" }));
  policy("cosFirst", false);
  assert.equal((await submit()).status, "已完成");
  assert.equal(temp, 8);
  assert.ok(
    posts.at(-1).content.every((x) => x[x.type].url.includes("uguu.se")),
  );
  policy("private", false);
  assert.throws(() => h.destination(pid, "video", true), /COS/);
  policy("blocked");
  assert.throws(() => h.destination(pid, "video", true), /禁止/);
  policy("public");
  assert.equal(h.destination(pid, "video", true).kind, "public");
  policy("private");
  fail = "put";
  assert.match(
    (await submit([refs[7]])).error,
    /腾讯云 COS.*上传.*ERR_TIMED_OUT/,
  );
  assert.equal(temp, 8);
  fail = "get";
  assert.match(
    (await submit([refs[7]])).error,
    /腾讯云 COS.*验证.*E_CONTENT_MISMATCH/,
  );
  assert.equal(temp, 8);
  h.put("uploads", {});
  policy("cosFirst");
  assert.equal((await submit([refs[7]])).status, "已完成");
  assert.equal(temp, 9);
  fail = "";
  assert.equal((await submit([refs[7]])).status, "已完成");
  assert.equal(temp, 9);
  assert.ok(posts.at(-1).content[0].video_url.url.includes("myqcloud.com"));
  policy("public");
  fail = "site";
  assert.match((await submit([refs[7]])).error, /Uguu.*上传.*HTTP 503/);
  assert.ok(
    hosts.timeoutMs(0) >= 60000 &&
      hosts.timeoutMs(50000000) > hosts.timeoutMs(1000000),
  );
});
