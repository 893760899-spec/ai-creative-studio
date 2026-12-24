// Offline renderer + main integration tests. Run using Electron in the source directory.
const { app, dialog, clipboard } = require("electron"),
  path = require("path"),
  fs = require("fs"),
  api = require("./app/api"),
  hosts = require("./app/hosts"),
  assert = require("node:assert/strict");
const qa = path.resolve("../v153");
fs.mkdirSync(qa, { recursive: true });
const dir = fs.mkdtempSync(path.join(qa, "test-"));
app.setPath("userData", dir);
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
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
}, 190000);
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
  w.setOpacity(0);
  w.webContents.on("console-message", (_, details) => {
    if (details.level === "error") log(String(details.message).slice(0, 140));
  });
  w.webContents.setBackgroundThrottling(false);
  w.webContents.once("did-finish-load", async () => {
    w.webContents.on("console-message", (_, e) => {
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
      await wait("!working");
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
      await wait("!working");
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
    const type = async (val) =>
      ev(
        "(()=>{const field=document.querySelector('textarea');field.value=" +
          JSON.stringify(val) +
          ";field.dispatchEvent(new Event('input',{bubbles:true}))})()",
      );
    const draft = async (code) =>
      ev(
        "(()=>{P().draft=draft('video');const d=D();d.seconds=4;d.ratio='9:16';" +
          code +
          ";refreshControls();})()",
      );
    await wait("document.querySelector('textarea')");
    await ev(
      "(async()=>{for(const kind of ['video','image'])db=await api('configure',{kind,value:'TEST_ONLY'});render();})()",
    );
    const feedFile = async (name, b) => {
      // Separate the renderer payload from the Electron command-line length limit.
      const s = b.toString("base64");
      await ev("window.qaData='';void 0");
      for (let j = 0; j < s.length; j += 256000)
        await ev("window.qaData+='" + s.slice(j, j + 256000) + "';void 0");
      await ev(
        "(async()=>{const [id]=await api('ingest',[{name:'" +
          name +
          "',bytes:Uint8Array.from(atob(window.qaData),c=>c.charCodeAt(0))}]);db=await api('info');(window.ids??=[]).push(id)})()",
      );
    };
    await feedFile("sample-product.jpg", picture);
    await feedFile("sample-clip.mp4", clip);
    await feedFile("标签细节.png", fs.readFileSync("app/brand.png"));

    const actQ = (a, id) =>
      action('[data-act="' + a + '"][data-id="' + id + '"]');
    const fill = async (q, v) => {
      await ev(
        "(()=>{const t=$(" +
          JSON.stringify(q) +
          ");t.focus();t.value=" +
          JSON.stringify(v) +
          ";t.dispatchEvent(new Event('input',{bubbles:true}));})()",
      );
      await delay(65);
    };
    const expect = async (s) =>
      assert.ok(
        await ev("!!(" + s + ")"),
        s + " " + (await ev("$('#toast').textContent")),
      );
    const capture = async (name, sel = "body") => {
      if (process.env.QA_PREVIEWS) {
        await snap(name, sel);
      }
    };
    w.setSize(1440, 900);
    await click("canvas");
    await ev("state.light=false;render();void 0");
    await capture("empty");
    await expect(
      "['header','#nav','.bar'].every(q=>getComputedStyle($(q)).backgroundColor==='rgb(18, 18, 21)')",
    );
    await expect(
      "getComputedStyle($('.boardIntro .purple')).backgroundColor==='rgb(244, 244, 246)'",
    );
    await ev("state.light=true;render();void 0");
    await click("shot");
    await expect("$('.shotDeck').offsetHeight===0");
    await capture("blank");
    await action(".shotName");
    await expect("$('.shotDeck').offsetHeight>0");
    await ev("renameShot(selected());void 0");
    await fill(".shotRename", "冬日暖光 · 产品特写");
    await ev(
      "$('.shotRename').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));void 0",
    );
    await expect("selected().title===$('.inspectHead h3').textContent");
    let copied;
    clipboard.writeText = (text) => {
      copied = text;
    };
    await action("[data-act=copyDeck]");
    assert.equal(copied, undefined);
    await ev(
      "P().name='示例项目 · 质感展示';render();addRefs([ids[0]]);D().aliases[ids[0]]='瓶身';refreshControls()",
    );
    await fill(
      ".node textarea",
      "@主体放在原木桌左侧，柔和自然光，细节清晰。",
    );
    await expect(
      "mountPrompt().value===D().prompt && D().prompt.includes('细节清晰')",
    );
    await fill(".inspector textarea", "@瓶身放在画面左侧，光线温暖柔和。");
    await expect("$('.node textarea').value===D().prompt");

    await ev(
      "D().type='image';D().model=db.models.image[0];D().shape='1:1';board();fit();icons()",
    );
    await ev("showDeck(P().sel);fit();void 0");
    await action("[data-act=copyDeck]");
    assert.equal(copied, "@瓶身放在画面左侧，光线温暖柔和。");
    log("PASS desktop clipboard and shot title");
    await capture("board");
    await ev("$('.panelFlip').click();fit()");
    await expect(
      "getComputedStyle($('.inspector')).display==='none'&&!$('.hideComposer')",
    );
    await expect(
      "['.assetNode','.assetNode .picture','.assetNode .nodeBottom'].every(q=>{let cs=getComputedStyle($(q));return cs.borderLeftWidth==='0px' && cs.boxShadow==='none' && cs.backgroundColor==='rgba(0, 0, 0, 0)'})",
    );
    await expect(
      "$('.plane > .panelFlip').getAttribute('aria-expanded')==='false'",
    );
    await capture("wide");

    await ev(`window.resizeCheck=(target,dx,dy)=>{
      const marker=$(target),pic=marker.parentElement.querySelector(".picture"),before=pic.getBoundingClientRect()
      const fire=(target,type,x,y)=>target.dispatchEvent(new PointerEvent(type,{pointerId:7,bubbles:true,clientX:x,clientY:y}))
      fire(marker,"pointerdown",400,300);fire(window,"pointermove",400+dx,300+dy);fire(window,"pointerup",400+dx,300+dy)
      const after=pic.getBoundingClientRect()
      return Math.abs(after.width-before.width)>15 && Math.abs(before.width/before.height-after.width/after.height)<.02
    };void 0`);
    await expect("resizeCheck('.assetNode .corner.nw',-48,-48)");
    await expect("resizeCheck('.shotNode .corner.se',78,78)");
    await expect("P().nodes.every(n=>n.mediaWidth>260)");
    await ev("board();tidy();icons();void 0");
    await capture("resize");
    await ev(
      `window.checkShot=selected();showDeck(checkShot.id);D().type='video';D().model=db.models.video[0];D().ratio='16:9';D().seconds=4;window.testTask={id:uid(),node:checkShot.id,project:P().id,result:ids[1],status:'已完成',d:structuredClone(D()),created:Date.now()};db.tasks.push(testTask);board();icons();fit();void 0`,
    );
    await wait("$('.shotNode .picture video')?.videoWidth>0");
    await ev("fit()");
    await expect(
      `(()=>{const v=$('.shotNode .picture video'),box=v.parentElement,s=getComputedStyle(box);return Math.abs(v.offsetWidth-box.offsetWidth)<1&&Math.abs(v.offsetHeight-box.offsetHeight)<1&&Math.abs(v.offsetWidth/v.offsetHeight-v.videoWidth/v.videoHeight)<.012&&s.borderLeftWidth==='0px'&&s.paddingLeft==='0px'})()`,
    );
    await ev("state.light=false;render();fit();void 0");
    await wait("$('#toast').hidden");
    await expect(
      "['.deckActions [data-id=model]','.deckActions .launch'].every(q=>$(q).scrollWidth<=$(q).clientWidth+1)",
    );
    await capture("video");
    await ev("showDeck(null);void 0");
    await capture("collapsed");
    await ev("showDeck(P().sel);void 0");
    await capture("toolbar", ".shotDeck");
    await ev("state.light=true;render();void 0");
    await ev(
      "testTask.result=ids[0];D().type='image';D().model=db.models.image[0];board();icons();fit();void 0",
    );
    await wait("$('.shotNode .picture img')?.naturalWidth>0");
    await expect(
      "$('.shotNode .picture img').offsetWidth===$('.shotNode .picture').offsetWidth && $('.shotNode .picture img').offsetHeight===$('.shotNode .picture').offsetHeight",
    );
    await ev("db.tasks.pop();board();fit();icons();void 0");
    log(
      "PASS independent resize, generated image and video native ratios, edge-to-edge media",
    );

    await ev("state.light=false;render();fit();void 0");
    await capture("night");
    await ev("state.light=true;render();void 0");
    await action(".shotNode .nodeTop [data-act=foldDeck]");
    await expect("$('.shotDeck').offsetHeight===0");
    await action(".shotNode .nodeTop [data-act=foldDeck]");
    await expect("$('.shotDeck').offsetHeight>0");
    await expect("!$('.lookRow') && !$('[data-act=direction]')");
    await fill(
      ".shotDeck textarea",
      "白色包装盒置于浅色台面，柔和自然光，细节清晰。",
    );
    await expect(
      "D().prompt.includes('自然光') && D().prompt===mountPrompt().value",
    );
    await action(".shotDeck [data-act=quantity]");
    await action('#fly [data-id="|2"]');
    await expect("D().count===3");
    await action(".shotDeck [data-act=deckAt]");
    await expect(
      "$('.shotDeck #suggest .mentionLine') && $$('#suggest').length===1".replace(
        "$$(",
        "many(",
      ),
    );
    await action("#suggest [data-act=mention]");
    await expect("document.activeElement===shotField(P().sel)");
    await ev(
      "window.oldNode=selected();window.testNode=addNode();P().edges=[[oldNode.id,testNode.id]];board();tidy();icons()",
    );
    await expect("$('.manual .snip') && P().edges.length===1");
    await ev(
      "$('.manual .snip circle').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));void 0",
    );
    await expect(
      "!$('.manual .snip') && P().edges.length===0 && P().nodes.includes(oldNode) && P().nodes.includes(testNode) && oldNode.d.refs.length>0",
    );
    await ev("state.light=false;render();void 0");
    await click("settings");
    await capture("settings", "#modal");
    await action(".keyDrawer summary");
    await capture("keys", "#modal");
    await click("close");
    await click("chat");
    await ev(
      "addRefs([ids[0]]);db.assets.find(f=>f.id===ids[2]).source='generated';indexCache=null;render();icons()",
    );
    await ev(
      "const demoGroup=uid();for(let number of [1,2])db.tasks.push({...testTask,project:P().id,id:uid(),result:ids[0],group:demoGroup,number,d:{...testTask.d,type:'image',model:db.models.image[0],count:2}});render();void 0",
    );
    await capture("chat");
    await fill(".composer textarea", "@");
    await capture("references", ".composer");
    await action(".originTabs button:last-child");
    await expect("$('#suggest .mentionLine')?.innerText.includes('标签细节')");
    await action("#suggest [data-act=mention]");
    await expect("D().refs.includes(ids[2])");
    log(
      "PASS 153 deck, sidebar, mention tabs, quantity, prompt sync and settings",
    );
    app.exit(0);
    return;

    log("ALL PASS");
    app.exit();
  });
});
require("./app/main");
