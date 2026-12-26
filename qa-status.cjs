// Offline renderer + main integration tests. Run using Electron in the source directory.
const { app, dialog, clipboard } = require("electron"),
  path = require("path"),
  fs = require("fs"),
  api = require("./app/api"),
  hosts = require("./app/hosts"),
  assert = require("node:assert/strict");
const qa = path.resolve("../status182");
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
    await ev("state.mode='canvas';state.folded=true;render();void 0");
    await ev("(()=>{const p=P();p.nodes=[];p.x=60;p.y=56;p.z=.84;for(const [i,status] of ['准备素材','排队中','生成中'].entries()){const n=addNode(null,{...draft(),resolution:'480p',ratio:'9:16',prompt:'测试镜头'});n.x=i*414;n.y=0;db.tasks.push({id:uid(),node:n.id,project:p.id,d:n.d,status,created:Date.now(),modified:Date.now(),progress:i===2?37:undefined})}board()})()");
    await delay(400);
    const stats=await ev("many('.rendering').map(e=>[e.querySelector('.flowBusy b').textContent,getComputedStyle(e.querySelector('.wbBadge')).display])");
    log(JSON.stringify(stats));
    assert.deepEqual(stats,[["准备中","none"],["排队中","none"],["生成中 37%","none"]]);
    await snap("status182","body");
    const sizes=await ev("(()=>{const box=document.createElement('div');document.body.append(box);const out=[32,40,48].map(w=>{box.style.cssText='width:'+w+'px;height:'+w+'px';box.innerHTML=poster({type:'video',id:uid(),name:'test'});const r=box.getBoundingClientRect(),s=box.querySelector('.playTag').getBoundingClientRect();return [w,s.width,s.height,Math.abs(r.x+r.width/2-s.x-s.width/2)+Math.abs(r.y+r.height/2-s.y-s.height/2)]});box.remove();return out})()");
    log(JSON.stringify(sizes));assert.ok(sizes.every(([,w,h,d])=>w>=14&&w<=18&&h===w&&d<1));
    log("ALL PASS");
    app.exit(0);
  });
});
require("./app/main");
