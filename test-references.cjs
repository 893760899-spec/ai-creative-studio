const test = require("node:test"),
  assert = require("node:assert/strict"),
  R = require("./app/references"),
  api = require("./app/api"),
  hosts = require("./app/hosts");
const lookup = (k) => ({
  id: k,
  type: k.startsWith("v") ? "video" : k.startsWith("s") ? "audio" : "image",
  name: k,
  url: "https://test.invalid/" + k,
});
const parse = (d) => R.scan(d, R.list(d, lookup));
test("混排中同一文件的引用、角色、请求顺序完全一致", () => {
  const d = {
    type: "video",
    prompt: "@产品放左侧，模仿@动作的运镜并保留@标签。",
    refs: ["v", "a", "s", "b"],
    aliases: { v: "动作", a: "产品", b: "标签", s: "音效" },
    model: api.models.video[0],
    mode: "reference",
    seconds: 4,
    resolution: "720p",
    ratio: "9:16",
  };
  for (const order of [
    ["v", "a", "s", "b"],
    ["s", "b", "v", "a"],
  ]) {
    d.refs = order;
    const manifest = R.list(d, lookup);
    const r = parse(d);
    assert.equal(r.issues.length, 0);
    assert.ok(
      r.resolved.startsWith(
        order[0] === "v" ? "图片1（产品）放" : "图片2（产品）放",
      ),
    );
    const content = api.payload(d, d.refs.map(lookup)).content;
    assert.deepEqual(
      content.map((x) => x.role),
      manifest.map((x) => x.role),
    );
    assert.deepEqual(
      content.map((x) => x[x.type].url),
      manifest.map((x) => lookup(x.id).url),
    );
  }
});
test("改名、连续中文、多个 @、换行、删除只改对应的引用", () => {
  const d = {
    refs: ["a", "b"],
    aliases: { a: "瓶身", b: "标签" },
    prompt: "@瓶身放左@标签在右\n@瓶身，标签不变",
  };
  R.rewrite(d, R.list(d, lookup), new Map([["a", "主图"]]));
  d.aliases.a = "主图";
  assert.equal(d.prompt, "@主图放左@标签在右\n@主图，标签不变");
  R.rewrite(d, R.list(d, lookup), new Map([["a", ""]]));
  assert.equal(d.prompt, "放左@标签在右\n，标签不变");
  assert.equal(parse(d).tokens[0].id, "b");
});
test("绑定 ID 优先，歧义及失效时不猜测，支持字面 @ 和邮箱", () => {
  const d = {
    refs: ["a", "b"],
    aliases: { a: "瓶身", b: "瓶身正面" },
    prompt: "@瓶身正面展示",
  };
  assert.equal(parse(d).issues.length, 1);
  d.bindings = [{ id: "a", text: "@瓶身", start: 0 }];
  R.rebase(d, "请让@瓶身正面展示");
  assert.equal(parse(d).tokens[0].id, "a");
  R.rebase(d, d.prompt + "，@@店铺 test@example.com");
  assert.equal(
    parse(d).resolved,
    "请让图片1（瓶身）正面展示，@店铺 test@example.com",
  );
  d.refs = ["b"];
  assert.equal(parse(d).issues.length, 1);
});
test("默认编号按拖动顺序更新，图片10不会被识别成图片1", () => {
  let d = {
    refs: Array.from({ length: 10 }, (_, i) => String(i)),
    prompt: "@图片1展示@图片10的效果",
  };
  R.sync(d, lookup);
  assert.equal(parse(d).tokens[1].id, "9");
  d.refs.reverse();
  R.sync(d, lookup);
  assert.equal(d.prompt, "@图片10展示@图片1的效果");
  assert.equal(parse(d).tokens[0].id, "0");
  d.refs = ["0"];
  R.sync(d, lookup);
  assert.ok(parse(d).issues.length > 0);
});
test("首尾帧交换与模型约束", () => {
  const d = {
    type: "video",
    prompt: "回弹",
    refs: ["a", "b"],
    model: api.models.video[0],
    mode: "frames",
    seconds: 4,
    resolution: "720p",
    ratio: "9:16",
  };
  for (const ids of [
    ["a", "b"],
    ["b", "a"],
  ]) {
    d.refs = ids;
    const manifest = R.list(d, lookup);
    assert.deepEqual(
      manifest.map((x) => x.frame),
      ["首帧", "尾帧"],
    );
    const r = api.payload(d, ids.map(lookup));
    assert.equal(r.content[0].image_url.url, lookup(ids[0]).url);
    assert.deepEqual(
      r.content.map((x) => x.role),
      manifest.map((x) => x.role),
    );
  }
  assert.throws(() => api.payload(d, ["a", "b", "c"].map(lookup)), /首帧/);
  assert.throws(() => api.payload(d, ["v"].map(lookup)), /首帧/);
});
test("模拟站点断线、顺序切换、回读失败不提交、成功后停止", async () => {
  const calls = [],
    bytes = Buffer.from("LOCAL-TEST");
  const send = async (url, o) => {
    calls.push(url);
    if (url.includes("tmpfiles.org"))
      throw Error(
        "net::ERR_CONNECTION_RESET https://example.invalid/?token=abc",
      );
    if (url.includes("litterbox"))
      return new Response("https://litter.catbox.moe/a.png");
    if (url.includes("litter.catbox"))
      return new Response("invalid", {
        headers: { "content-type": "image/png" },
      });
    if (url.includes("uguu.se/upload"))
      return Response.json({ files: [{ url: "https://a.uguu.se/test.png" }] });
    return new Response(bytes, { headers: { "content-type": "image/png" } });
  };
  const result = await hosts.upload(
    bytes,
    "png",
    "image/png",
    () => {},
    hosts.sites,
    send,
  );
  assert.equal(result.site, "Uguu");
  assert.equal(result.log.length, 3);
  assert.match(result.log[0], /ERR_CONNECTION_RESET/);
  assert.match(result.log[1], /文件不匹配/);
  assert.doesNotMatch(result.log.join(""), /token|abc/);
  assert.ok(!calls.some((x) => x.includes("tmpfile.link")));
});
