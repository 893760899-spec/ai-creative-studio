// Offline renderer + main integration tests. Run using Electron in the source directory.
const { app, dialog, clipboard } = require("electron"),
  path = require("path"),
  fs = require("fs"),
  api = require("./app/api"),
  hosts = require("./app/hosts"),
  assert = require("node:assert/strict");
const qa = path.resolve("../v168");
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
    await ev(
      "db=await0".replace(
        "db=await0",
        "(async()=>{db=await api('cos',{bucket:'mock-12345',region:'ap-test',id:'abc',secret:'abc'});await api('connection',{action:'enable'})})()",
      ),
    );
    const root = path.join(dir, "AI");
    fs.writeFileSync(path.join(root, "inbox", "demo.jpg"), picture);
    const child = require("child_process");
    let cli = path.join(root, "cli.cjs");
    function run(args, input) {
      return new Promise((resolve, reject) => {
        const p = child.spawn(process.execPath, [cli, ...args], {
          windowsHide: true,
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        });
        let out = "";
        p.stdout.on("data", (b) => (out += b));
        p.stderr.on("data", (b) => log(String(b).slice(0, 120)));
        p.on("close", () => {
          try {
            resolve(JSON.parse(out));
          } catch {
            reject(Error("CLI failed " + out.slice(0, 100)));
          }
        });
        p.stdin.end(input || "");
      });
    }
    const a = await run(["project", "create", "--name", "春日短片"]);
    assert.ok(a.ok, JSON.stringify(a));
    const pid = a.data.project_id;
    const rpc = await run(
      ["mcp", "serve"],
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "project_list", arguments: {} },
      }) + "\n",
    );
    assert.equal(
      JSON.parse(rpc.result.content[0].text).data[0].project_id,
      pid,
    );
    log("PASS CLI -> MCP visible");
    const cmd = (name, args = {}) =>
      ev(
        "commandAI(" +
          JSON.stringify(name) +
          "," +
          JSON.stringify({ project_id: pid, ...args }) +
          ")",
      );
    const getRev = async () => (await cmd("project_get")).revision;
    const edit = async (name, args) =>
      cmd(name, { revision: await getRev(), ...args });
    const row = await edit("asset_import", {
      asset_id: "A",
      filename: "demo.jpg",
      category: "prop",
      alias: "商品",
    });
    const refs = [
      { asset_id: "A", version_id: "v1", role: "reference_image", order: 1 },
    ];
    await edit("shot_import", {
      shots: [
        {
          shot_id: "S1",
          name: "产品特写",
          raw_prompt: "@商品 暖光下展示",
          refs,
        },
        {
          shot_id: "S2",
          name: "动作衔接",
          raw_prompt: "@视频1 延续前镜，缓慢推进",
          depends_on: { shot_id: "S1" },
        },
        {
          shot_id: "S3",
          name: "结尾",
          raw_prompt: "@视频1 承接上一段，产品定格",
          depends_on: { shot_id: "S2" },
        },
      ],
    });
    await assert.rejects(edit("plan_prepare", { shot_id: "S1" }), /审核/);
    await assert.rejects(edit("plan_prepare", { shot_id: "S2" }), /审核/);
    await assert.rejects(
      cmd("shot_update", { revision: a.data.revision, shot_id: "S1" }),
      /画布已变化/,
    );
    await ev(
      "state.mode='canvas';state.current.canvas='" +
        pid +
        "';render();fit();void 0",
    );
    await ev(
      "P().uploadPolicy='private';P().sel=findShot(P(),'S1').id;board();void 0",
    );
    await ev("save()");
    const idPair = { asset_id: "A", version_id: "v1" };
    await assert.rejects(
      edit("asset_approve", {
        items: [idPair, { ...idPair, version_id: "v404" }],
      }),
      /版本/,
    );
    assert.equal(
      (await cmd("asset_get", idPair))[0].approval_status,
      "pending",
    );
    assert.ok((await cmd("asset_preview", idPair)).jpeg);
    await edit("asset_update", {
      ...idPair,
      role_name: "示例商品",
      tags: "示例 商品",
    });
    const audit = await run([
      "asset",
      "approve",
      "--project",
      pid,
      "--revision",
      await getRev(),
      "--asset",
      "A",
      "--version-id",
      "v1",
    ]);
    assert.ok(audit.ok, JSON.stringify(audit));
    assert.equal((await cmd("asset_get", idPair))[0].approvedBy, "AI");
    const approval = await run(
      ["mcp", "serve"],
      JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "asset_approve",
          arguments: {
            project_id: pid,
            revision: await getRev(),
            items: [idPair],
          },
        },
      }) + "\n",
    );
    assert.equal(approval.result.isError, false);
    assert.equal(submits, 0);
    log("PASS CLI and MCP approvals, no paid action, rollback, preview");
    for (let i = 1; i <= 3; i++) {
      const shot_id = "S" + i;
      await ev(
        "P().sel=findShot(P(),'" + shot_id + "').id;board();fit();void 0",
      );
      if (i > 1)
        assert.ok(
          await ev(
            "selected().dep.result_version_id&&selected().d.refs.length===1",
          ),
        );
      assert.ok(
        await ev(
          "(()=>{const n=structuredClone(selected());n.d.prompt='遗漏';try{flowCheck(P(),n);return false}catch(e){return e.message.includes('漏引')}})()",
        ),
      );
      if (i === 1) {
        await ev("P().uploadPolicy='public';save()");
        assert.equal((await edit("plan_prepare", { shot_id })).route, "public");
        await ev("P().uploadPolicy='private';save()");
      }
      const plan = await edit("plan_prepare", { shot_id });
      const reply = await cmd("submit_generation", {
        operation_id: plan.operation_id,
      });
      assert.equal(reply.status, "NEED_APPROVAL");
      assert.equal(submits, i - 1);

      await wait("$('#generationReview')");
      await action("#generationReview [value=go]");
      await wait("!working&&list(selected()).at(-1)?.result");
      assert.equal(submits, i);
      await wait("$('.picture video[controls]')");
      assert.equal(plan.actual_references.length, 1);
      const job = await cmd("task_status", { operation_id: plan.operation_id });
      assert.ok(job.result);
      if (i < 3) {
        assert.ok(
          await ev(
            "findShot(P(),'S" +
              (i + 1) +
              "').d.refs.includes(list(selected()).at(-1).result)",
          ),
        );
        await assert.rejects(
          edit("plan_prepare", { shot_id: "S" + (i + 1) }),
          /审核|采用/,
        );
      }
      assert.equal((await cmd("doctor")).shot_adoption, "ai");
      await assert.rejects(
        edit("shot_adopt", {
          shot_id: i === 1 ? "S2" : "S1",
          task_id: job.task_id,
        }),
        /不匹配/,
      );
      if (i === 1) {
        const res = await run([
          "shot",
          "adopt",
          "--project",
          pid,
          "--revision",
          await getRev(),
          "--shot",
          shot_id,
          "--task",
          job.task_id,
        ]);
        assert.ok(res.ok, JSON.stringify(res));
      } else {
        const answer = await run(
          ["mcp", "serve"],
          JSON.stringify({
            jsonrpc: "2.0",
            id: 8,
            method: "tools/call",
            params: {
              name: "shot_adopt",
              arguments: {
                project_id: pid,
                revision: await getRev(),
                shot_id,
                task_id: job.task_id,
              },
            },
          }) + "\n",
        );
        assert.equal(answer.result.isError, false, JSON.stringify(answer));
      }
      const repeated = await edit("shot_adopt", {
        shot_id,
        operation_id: plan.operation_id,
      });
      assert.equal(repeated.result_version_id, job.task_id);
      assert.equal((await cmd("shot_get", { shot_id })).status, "approved");
      assert.equal(submits, i);
      log("PASS shot " + i + " submitted once, reviewed");
    }
    assert.equal(calls[1].content[0].role, "reference_video");
    assert.equal(publicUploads, 0);
    await ev("state.folded=true;render();layoutAI(P());fit();icons();void 0");
    await delay(2600);
    await ev("fit();void 0");
    await delay(1200);
    await ev(
      "document.querySelectorAll('video').forEach(v=>{v.muted=true;v.play().then(()=>v.pause())});void 0",
    );
    await delay(2400);
    log(
      await ev(
        "JSON.stringify(Array.from(document.querySelectorAll('video'),v=>[v.videoWidth,v.readyState,v.error?.message]))",
      ),
    );
    await snap("canvas", "body");

    await action("#nav [data-act=sOpen]");
    await wait("many('.sTile').length>=4");
    await delay(1700);
    await snap("shelf", "#modal");
    await action("[data-act=sEdit]");
    await action("[data-act=sRole]");
    await ev("$('#sfrole_name').value='窗边';$('#sfCat').value='scene';void 0");
    await action("[data-act=sSave]");
    await wait("resources(P()).length===5");
    assert.equal(await ev("P().resources.at(-1).approval_status"), "approved");
    await action("#modal [data-act=close]");
    log("PASS project assets, roles, lock, generated results");
    await assert.rejects(cmd("library_list", {}), /全库/);
    await action("[data-act=ai]");
    await action("[data-act=libraryAccess][data-id=index]");
    await action(".pmConfirm .purple");
    await wait("!working");
    await action("#modal [data-act=close]");
    const page = await cmd("library_list", { limit: 1 });
    assert.ok(
      page.total >= 4 && page.items.length === 1 && page.next_offset === 1,
    );
    const item = (await cmd("library_search", { query: "窗边" })).items[0];
    assert.equal(item.records.length, 2);
    await assert.rejects(
      cmd("library_preview", { file_id: item.file_id }),
      /缩略图/,
    );
    await action("[data-act=ai]");
    await action("[data-act=libraryAccess][data-id=preview]");
    await action(".pmConfirm .purple");
    await wait("!working");
    await action("#modal [data-act=close]");
    assert.ok(
      (await cmd("library_preview", { file_id: item.file_id })).jpeg.startsWith(
        "/9j/",
      ),
    );
    const out = await run(["library", "list", "--limit", "1"]);
    assert.equal(out.data.items.length, 1);
    const pic = await run(
      ["mcp", "serve"],
      JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "library_preview",
          arguments: { file_id: item.file_id },
        },
      }) + "\n",
    );
    assert.equal(pic.result.content[0].type, "image");
    await action("[data-act=ai]");
    await action("[data-act=libraryAccess][data-id=off]");
    await wait("!working");
    assert.equal((await run(["library", "list"])).code, "ACCESS_DENIED");
    await ev("api('connection',{action:'disable'})");
    log("PASS full library access, pagination, search, preview");
    const storage = require("./app/storage");
    assert.equal(storage.allowed("C:/anything"), false);
    const destination = fs.mkdtempSync(path.join(qa, "测试目录 "));
    dialog.showOpenDialog = async () => ({
      filePaths: [destination],
      canceled: false,
    });
    await ev("document.querySelector('.flowFolders').open=true;void 0");
    await action("[data-act=moveAI]");
    await action(".pmConfirm .purple");
    await wait("!working");
    const changed = await ev("api('connection')");
    assert.ok(changed.root.startsWith(destination), JSON.stringify(changed));
    assert.ok(
      fs
        .readFileSync(path.join(changed.root, "inbox", "demo.jpg"))
        .equals(picture),
    );
    assert.ok(fs.existsSync(path.join(root, "inbox", "demo.jpg")));
    assert.ok(!fs.existsSync(path.join(root, "session.json")));
    await ev("api('connection',{action:'enable'})");
    cli = path.join(changed.root, "cli.cjs");
    assert.ok((await run(["doctor"])).ok);
    await ev("api('connection',{action:'disable'})");
    log("PASS relocate, old file preserved, new CLI working");
    log("ALL PASS");
    app.exit(0);
  });
});
require("./app/main");
