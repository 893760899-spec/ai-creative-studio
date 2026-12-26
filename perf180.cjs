// Offline renderer + main integration tests. Run using Electron in the source directory.
const { app, dialog, clipboard } = require("electron"),
  path = require("path"),
  fs = require("fs"),
  api = require("./app/api"),
  hosts = require("./app/hosts"),
  assert = require("node:assert/strict");
const qa = path.resolve("../bench");
fs.mkdirSync(qa, { recursive: true });
const dir = fs.mkdtempSync(path.join(qa, "test-"));
app.setPath("userData", dir);
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
const log = (s) => fs.appendFileSync(path.join(qa, "scenarios.log"), s + "\n");
const fail = (e) => {
  log("FAIL " + e.stack);
  app.exit(2);
};
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);
setTimeout(() => {
  log("FAIL timeout");
  app.exit(3);
}, 90000);
let publicUploads = 0,
  privateUploads = 0,
  submits = 0,
  broken = false,
  dropReply = false;
const picture = fs.readFileSync(
  process.env.QA_FIXTURE ||
    (fs.existsSync("../sample.jpg") ? "../sample.jpg" : "app/brand.png"),
);
const clip = fs.readFileSync(
  process.env.QA_CLIP || "../../outputs/sample-4s.mp4",
);
const calls = [],
  objects = new Map();
const realUpload = hosts.upload;
hosts.upload = async () => {
  publicUploads++;
  throw Error("tmpfiles.org · 上传 · ERR_CONNECTION_RESET。未提交生成。");
};
hosts.systemFetch = async (url, opts) => {
  assert.ok(
    url.includes("myqcloud.com/ai-studio/") && url.includes("q-signature="),
  );
  if (typeof broken === "number" && opts.method === "PUT" && --broken === 0)
    return new Response("", { status: 403 });
  if (broken === true || (broken === "readback" && opts.method !== "PUT"))
    throw Error(
      "net::ERR_CONNECTION_RESET https://example.invalid/?q-signature=SECRET",
    );
  let p = new URL(url).pathname;
  if (opts.method === "PUT") {
    privateUploads++;
    objects.set(p, opts.body);
  }
  return new Response(objects.get(p));
};
api.request = async (k, route, body) => {
  if (route === "/models")
    return {
      data: api.models.video.concat(api.models.image).map((id) => ({ id })),
    };
  if (route === "/videos") {
    submits++;
    calls.push(body);
    if (dropReply) throw Error("net::ERR_CONNECTION_RESET");
    return { id: "mock" + submits };
  }
  if (route.endsWith("content")) return clip;
  if (route.startsWith("/images/")) {
    submits++;
    calls.push(body);
    return {
      data: [{ b64_json: fs.readFileSync("app/brand.png").toString("base64") }],
    };
  }
  if (route.startsWith("/videos/")) return { status: "completed" };
  throw Error("Unmocked endpoint");
};
dialog.showMessageBox = async () => ({ response: 0 });
app.on("browser-window-created", (_, w) => {
  w.setOpacity(0.01);
  w.webContents.on("console-message", (_, details) => {
    if (details.level === "error") log(String(details.message).slice(0, 140));
  });
  w.webContents.setBackgroundThrottling(false);
  w.webContents.once("did-finish-load", async () => {
    w.webContents.on("console-message", (_, e, message) => {
      log(message);
      if (e.level === "error") log(e.message + " @" + e.lineNumber);
    });
    w.showInactive();
    const ev = (s) =>
        w.webContents.executeJavaScript(s, true).catch((e) => {
          throw Error(s.slice(0, 160) + e);
        }),
      delay = (ms) => new Promise((r) => setTimeout(r, ms));
    const wait = async (s, n = 80) => {
      for (let a = 0; a < n; a++) {
        if (await ev("!!(" + s + ")")) return;
        await delay(60);
      }
      throw Error(
        "timeout " +
          s +
          " " +
          (await ev(
            'document.querySelector("#reviewIssue")?.textContent+" "+document.querySelector("#toast")?.textContent',
          )),
      );
    };
    const action = async (s) => {
      if (!/pmConfirm|generationReview/.test(s)) await wait("!working");
      await ev("document.querySelector(" + JSON.stringify(s) + ").click()");
      await delay(80);
    };
    const click = (a) => action('[data-act="' + a + '"]');
    const send = async () => {
      await click("send");
      await wait("document.querySelector('.confirmJob[open]')");
    };
    const closeReview = async (go) => {
      await ev(
        'document.querySelector(".confirmJob [value=' +
          (go ? "go" : "cancel") +
          ']").click()',
      );
      if (!/pmConfirm|generationReview/.test(s)) await wait("!working");
      await delay(180);
    };
    const snap = async (name, sel = ".confirmJob") => {
      if (!process.env.QA_PREVIEWS) return;
      w.webContents.invalidate();
      await delay(620);
      const rect = await ev(
        "(()=>{let r=document.querySelector(" +
          JSON.stringify(sel) +
          ").getBoundingClientRect();return {x:Math.max(0,Math.round(r.x)-14),y:Math.max(0,Math.round(r.y)-14),width:Math.round(r.width)+28,height:Math.round(r.height)+28}})()",
      );
      w.webContents.invalidate();
      const img = await w.webContents.capturePage(rect, {
        stayHidden: true,
        stayAwake: true,
      });
      fs.writeFileSync(path.join(qa, name + ".png"), img.toPNG());
    };
    await wait("state&&db");
    const id = await ev(
      "api('ingest',[{name:'fixture.mp4',bytes:new Uint8Array(" +
        JSON.stringify(Array.from(clip)) +
        ")}]).then(arr=>arr[0])",
    );
    await ev(
      "(async()=>{state.mode='canvas';db=await api('info');window.savedCount=0;window.paints=0;const s=save,b=board;save=(...a)=>{savedCount++;if(window.tracing)console.log(new Error().stack);return s(...a)};board=(...a)=>{paints++;return b(...a)}})()",
    );
    w.showInactive();
    await ev("(async()=>{const tasks=[];const bytes="+JSON.stringify(Array.from(clip))+";for(let i=1;i<40;i++){const b=new Uint8Array(bytes);b[b.length-1]=i;await api('ingest',[{name:'clip'+i+'.mp4',bytes:b}])}db=await api('info');return true})()")
    await ev("(" + stress180.toString() + ")()");
    log(
      "loaded " +
        (await ev(
          "JSON.stringify([document.visibilityState,many('.node').length,!!window.requestAnimationFrame])",
        )),
    );
    await wait("many('.world .node img.still').filter(x=>x.naturalWidth>0).length===40",600)
    log("PASS 40 covers loaded before sampling")
    await delay(500);
    await snap("stress", "body");
    log(JSON.stringify(app.getGPUFeatureStatus()));
    const perf = await ev("(" + measure180.toString() + ")()");
    log("PERF " + JSON.stringify(perf));
    assert.equal(perf.video, 0);
    assert.equal(perf.mutations, 0);
    assert.equal(perf.during, 0);
    assert.equal(perf.writes, 1);
    assert(
      perf.frames &&
        perf.loaded &&
        perf.lod &&
        perf.center &&
        perf.single &&
        perf.released &&
        perf.edgeStable &&
        perf.offline,
    );
    log(
      "PASS 40 video cards / clipping / zoom anchor / drag / debounce / missing / preview disposal",
    );
    function stress180() {
      const p=P(), sampleVideos=db.assets.filter(f=>f.type==="video");
      p.nodes = [];
      p.edges = [];
      p.sel = null;
      p.x = 20;
      p.y = 22;
      p.z = 0.5;
      for (let i = 0; i < 40; i++) {
        const node = {
          id: uid(),
          asset:sampleVideos[i%sampleVideos.length].id,
          x: (i % 8) * 322,
          y: Math.floor(i / 8) * 280,
        };
        if (i && i % 8) p.edges.push([p.nodes.at(-1).id, node.id]);
        p.nodes.push(node);
      }
      p.nodes.push({ id: uid(), asset: uid(), x: 0, y: 1330 });
      render();
      return true;
    }
    async function measure180() {
      const p = P(),
        plane = $(".plane"),
        node = $(".world .node"),
        el = node.querySelector(".picture"),
        tick = () => new Promise((resolve) => requestAnimationFrame(resolve)),
        sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const loaded = !!el.querySelector("img")?.naturalWidth,
        video = many("video").length,
        offline = !!$(".offline");
      const other = many(".wireInk").at(-1),
        initial = other.getAttribute("d"),
        first = $(".wireInk"),
        start = first.getAttribute("d");
      window.tracing=true;savedCount = paints = 0;
      const dispatch = (target, type, x, y, button = 0) =>
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            clientX: x,
            clientY: y,
            pointerId: 7,
            button,
          }),
        );
      const sample = async (fn) => {
        let last = await tick(),
          times = [];
        for (let i = 0; i < 100; i++) {
          fn(i);
          const now = await tick();
          if (i >= 10) times.push(now - last);
          last = now;
        }
        times.sort((a, b) => a - b);
        return {
          fps: +(
            (times.length * 1000) /
            times.reduce((a, b) => a + b, 0)
          ).toFixed(2),
          p95: +times[Math.floor(times.length * 0.95)].toFixed(1),
          slow: times.filter((t) => t > 20).length,
        };
      };
      dispatch(el, "pointerdown", 30, 60);
      console.log("drag");
      const frames = await sample((i) =>
        dispatch(plane, "pointermove", 50 + i, 90 + (i % 30)),
      );
      window.tracing=false;const during = savedCount,
        mutations = paints,
        edgeStable =
          other.getAttribute("d") === initial &&
          first.getAttribute("d") !== start;
      dispatch(plane, "pointerup", 149, 99);
      await sleep(420);
      const writes = savedCount;
      dispatch(plane, "pointerdown", 20, 30, 1);
      console.log("pan");
      const pan = await sample((i) =>
        dispatch(plane, "pointermove", 25 + i, 30 + i / 2, 1),
      );
      dispatch(plane, "pointerup", 124, 80, 1);
      const x = (236 - p.x) / p.z,
        y = (320 - p.y) / p.z;
      console.log("zoom");
      const scale = await sample((i) =>
        zoom(i < 50 ? 1.005 : 1 / 1.005, 236, 320),
      );
      const center =
        Math.abs((236 - p.x) / p.z - x) < 1e-6 &&
        Math.abs((320 - p.y) / p.z - y) < 1e-6;
      zoom(0.46/p.z,236,320);
      await tick();
      const detail=P().z>=0.45 && !$(".plane").classList.contains("overview");
      zoom(0.44/p.z,236,320);
      await tick();
      const lod=detail && P().z<0.45 && $(".plane").classList.contains("overview");
      const tag = el.querySelector(".playTag");
      tag.click();
      const inline = many("video").length === 1;
      el.dispatchEvent(new PointerEvent("pointerleave"));
      const left = !many("video").length;
      previewAsset(p.nodes[0].asset);
      const single = inline && left && many("video").length === 1;
      close();
      return {
        frames,
        pan,
        scale,
        video,
        loaded,
        offline,
        edgeStable,
        during,
        writes,
        mutations,
        center,
        lod,
        single,
        released: !many("video").length,
      };
    }

    log("ALL PASS");
    app.exit(0);
  });
});
require("./app/main");
