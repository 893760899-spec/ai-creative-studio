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
}, 260000);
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
        "document.activeElement.blur();commandAI(" +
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
        "';try{render();fit()}catch(e){console.error(e.stack);throw e};void 0",
    );
    await ev(
      "P().uploadPolicy='private';P().sel=findShot(P(),'S1').id;board();void 0",
    );
    await ev("save()");
    await ev("document.activeElement.blur();void 0");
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
      assert.ok(
        await ev(
          "!!document.querySelector('[data-act=send][aria-busy=true]:disabled') && !$('#toast').hidden && !!$('.dock') && !$('#wbMap') && queueBody().includes('准备中') && $('.generationLive').textContent.includes('准备中')",
        ),
      );
      await action("#generationReview [value=go]");
      await wait("!working&&list(selected()).at(-1)?.result");
      assert.equal(submits, i);
      await wait("$('.picture img.still')");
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
    assert.ok(
      await ev(
        "many('.sPic .playTag,.world .picture .playTag').filter(x=>x.offsetWidth).every(x=>{const b=x.parentElement.getBoundingClientRect(),r=x.getBoundingClientRect();return r.left>=b.left&&r.right<=b.right&&r.top>=b.top&&r.bottom<=b.bottom})",
      ),
    );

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

    await ev("close();state.mode='canvas';render();void 0");
    await assert.rejects(edit("shot_delete", { shot_id: "S1" }), /force/);
    await assert.rejects(
      edit("asset_delete", { ...idPair, permanent: true }),
      /force/,
    );
    await assert.rejects(
      edit("submit_batch", { shot_ids: ["S1"], max_cost: 0 }),
      /预算/,
    );
    const b = await edit("shot_clone", { shot_id: "S1" });
    await edit("shot_batch_update", {
      shot_ids: [b.shot_id],
      params: { model: "seedance-2.6-flash", resolution: "480p", seconds: 4 },
    });
    assert.equal(await ev("selected().d.resolution"), "480p");
    await edit("shot_delete", { shot_id: b.shot_id, force: true });
    log("PASS force, clone, 480p, batch and budget");
    const f = await edit("frame_extract", { shot_id: "S3", time: "tail" });
    assert.ok(f.asset_id);
    await edit("asset_delete", { asset_id: f.asset_id, permanent: true });
    assert.ok(!(await ev("asset('" + f.asset_id + "')")));
    const rough = await edit("project_export_roughcut", {});
    assert.ok(rough.asset_id);
    assert.equal(await ev("api('batch',P().id)"), 3);
    assert.ok(
      fs
        .readdirSync(path.join(dir, "media", "projects"), { recursive: true })
        .filter(
          (x) => String(x).includes("videos") && String(x).endsWith(".mp4"),
        ).length >= 4,
    );
    log(
      "PASS frame, deletion, ordered export, roughcut / project folders / immediate feedback / no minimap",
    );
    const z = path.join(dir, "demo.zip");
    dialog.showSaveDialog = async () => ({ filePath: z, canceled: false });
    assert.equal(await ev("api('zip',{project:P().id})"), z);
    dialog.showOpenDialog = async () => ({ filePaths: [z], canceled: false });
    const cnt = await ev("state.projects.length");
    await ev("actions150.loadWB()");
    assert.equal(await ev("state.projects.length"), cnt + 1);
    assert.equal(await ev("shotsOf(P()).filter(chosen).length"), 3);
    await ev("versionPanel(shotsOf(P())[0].id);void 0");
    assert.equal(await ev("many('#wbCompare video').length"), 2);
    log("PASS ZIP import, remap, compare");

    await ev("close();state.current.canvas='" + pid + "';render();void 0");
    const adoption = await ev("findShot(P(),'S1').adopt");
    await ev("db.options={limit:1,direct:false};api('options',db.options)");
    const issue = await ev(
      "(async()=>{const n=findShot(P(),'S1');const d=structuredClone(n.d);d.refs=[];d.prompt='test queue';d.resolution='480p';d.model='seedance-2.6-flash';const a={project:P().id,node:n.id,d};return (await api('preview',a)).issue})()",
    );
    assert(!issue, issue);
    const request = api.request;
    let serial = 0;
    api.request = async (k, route, body) => {
      if (route === "/videos") return { id: "queued" + ++serial };
      if (route === "/videos/queued1") return { status: "queued" };
      if (route === "/videos/queued2")
        return { status: "failed", error: { message: "content_filter" } };
      return request(k, route, body);
    };
    const queue = async (text) =>
      ev(
        "(async()=>{const n=findShot(P(),'S1');const d=structuredClone(n.d);d.refs=[];d.prompt='" +
          text +
          "';d.resolution='480p';d.model='seedance-2.6-flash';const a={project:P().id,node:n.id,d};const {ticket,issue}=await api('preview',a);if(issue)throw Error(issue);return api('create',{...a,ticket,confirmed:true,operation:uid()})})()",
      );
    const first = await queue("queue1");
    await assert.rejects(queue("queue1"), /上一任务/);
    const second = await queue("queue2");
    await delay(400);
    assert.equal(serial, 1);
    await wait("!!$('.rendering .flowBusy')");
    assert.ok(
      await ev(
        "many('.rendering .flowBusy').every(x=>getComputedStyle(x.parentElement.querySelector('.wbBadge')).display==='none')",
      ),
    );
    await snap("queue182", "body");
    await ev("api('cancel','" + first + "')");
    await wait("task('" + second + "')?.status==='生成失败'");
    assert.equal(serial, 2);
    assert.equal(await ev("findShot(P(),'S1').adopt"), adoption);
    assert.match(await ev("task('" + second + "').error"), /审核/);
    log(
      "PASS queue limit, duplicate, cancel, rejection and adoption retention",
    );
    const before = await ev("shotsOf(P()).length");
    await ev("P().sel=shotsOf(P())[0].id;board();save()");
    await ev("actions150.cloneWB()");
    await ev("undoCanvas(true)");
    assert.equal(await ev("shotsOf(P()).length"), before);
    await ev("undoCanvas(false)");
    assert.equal(await ev("shotsOf(P()).length"), before + 1);
    log("PASS undo redo");
    const prod = require("./app/production");
    const bytes = await prod.compress(process.env.QA_CLIP, dir);
    assert.ok(bytes.length > 100);
    const png = await prod.frame(process.env.QA_CLIP, 1);
    assert.equal(png[0], 137);
    log("PASS compression and timed frame");
    await ev("api('connection',{action:'enable'})");
    const invoke180 = async (name, args = {}, rpc = false) => {
      const input = { project_id: pid, revision: await getRev(), ...args };
      if (!rpc) return run([name, "--input", JSON.stringify(input)]);
      const result = await run(
        ["mcp", "serve"],
        JSON.stringify({
          jsonrpc: "2.0",
          id: 40,
          method: "tools/call",
          params: { name, arguments: input },
        }) + "\n",
      );
      return result.result.structuredContent;
    };
    const caps = await run(["get_capabilities"]);
    assert.equal(caps.data.tools.length, 50);
    const spec = {
      shot_id: "T1",
      x: 82,
      y: 56,
      raw_prompt: "@商品 测试",
      name: "细节",
      refs,
      params: { model: "seedance-2.6-flash", resolution: "480p", seconds: 4 },
    };
    for (const rpc of [false, true]) {
      const key = rpc ? "M" : "C",
        j = await invoke180("shot_create_full", { ...spec, shot_id: key }, rpc);
      assert(j.ok, JSON.stringify(j));
      const ops = [
        { name: "shot_create_full", args: { ...spec, shot_id: key + "2" } },
        { name: "node_move", args: { shot_id: key + "2", x: 440, y: 512 } },
        {
          name: "shot_update",
          args: { shot_id: key, raw_prompt: "@商品 轻推" },
        },
      ];
      const orig = await ev(
        "(()=>{window.savedCount=0;window.paints=0;const s=window.onceS??=save,b=window.onceB??=board;save=(...a)=>{savedCount++;if(window.tracing)console.log(new Error().stack);return s(...a)};board=(...a)=>{paints++;return b(...a)};window.keepNode=nodeEl(findShot(P(),'S1'));return true})()",
      );
      const z = await invoke180("batch_ops", { ops }, rpc);
      assert(z.ok, JSON.stringify(z));
      assert.deepEqual(
        await ev("[savedCount,paints,keepNode===nodeEl(findShot(P(),'S1'))]"),
        [1, 1, true],
      );
      const check = await invoke180("project_summary", {}, rpc);
      assert(
        check.ok &&
          check.data.assets.some(
            (x) => x.asset_id === "A" && x.locked && x.reference_count >= 3,
          ) &&
          check.data.shots.some(
            (x) => x.shot_id === key + "2" && x.resolution === "480p",
          ) &&
          check.data.cost.estimated > 0,
        JSON.stringify(check),
      );
      const rev = await getRev();
      const bad = await invoke180(
        "batch_ops",
        {
          ops: [
            { name: "node_move", args: { shot_id: key, x: 999, y: 999 } },
            ops[0],
          ],
        },
        rpc,
      );
      assert(!bad.ok);
      assert.equal(await getRev(), rev);
      assert.equal((await cmd("shot_get", { shot_id: key })).x, 82);
      log(
        "PASS " +
          (rpc ? "MCP" : "CLI") +
          " combo tools / revision rollback / one write one paint",
      );
    }
    await ev("api('connection',{action:'disable'})");
    w.showInactive();
    const pics = Array.from({ length: 7 }, (_, i) => {
      const file = path.join(dir, i + ".png");
      fs.writeFileSync(
        file,
        require("electron")
          .nativeImage.createFromBuffer(picture)
          .resize({ width: 480 + i, height: 480 })
          .toPNG(),
      );
      return file;
    });
    const movie = path.join(dir, "test.mp4");
    fs.writeFileSync(movie, clip);
    dialog.showOpenDialog = async () => ({
      filePaths: [...pics, movie],
      canceled: false,
    });
    await ev(
      "(async()=>{const p=project('canvas');state.projects.push(p);state.current.canvas=p.id;p.uploadPolicy='cosFirst';render();await save();const refs=await api('pick');db=await api('info');addNode(null,{...draft(),prompt:'展示商品',refs,resolution:'480p',model:'seedance-2.6-flash',seconds:4});board();await save()})()",
    );
    await ev("state.folded=false;board();showDeck(P().sel);void 0");
    await delay(250);
    const chips = await ev(
      "many('.chipPic .playTag,.thumb .playTag').map(t=>{const r=t.parentElement.getBoundingClientRect(),s=t.getBoundingClientRect();return [r.width,s.width,Math.abs(s.x+s.width/2-r.x-r.width/2)+Math.abs(s.y+s.height/2-r.y-r.height/2)]})",
    );
    log("SMALL " + JSON.stringify(chips));
    assert.ok(
      chips.some(
        ([w, a, off]) => w > 0 && w <= 48 && a >= 14 && a <= 18 && off < 1,
      ),
    );
    await snap("chips182", "body");
    const startPut = privateUploads,
      startPosts = submits,
      startPublic = publicUploads;
    let seen = false;
    api.request = async (k, route, body) => {
      if (route.startsWith("/videos/") && !seen) {
        seen = true;
        return { status: "in_progress", progress: 37 };
      }
      return request(k, route, body);
    };
    await ev("$('.shotNode [data-act=send]').click();void 0");
    await wait("$('#generationReview')");
    const covers = await ev(
      "many('.videoCover>.playTag').map(t=>{const b=t.parentElement,r=b.getBoundingClientRect(),s=t.getBoundingClientRect();return [b.parentElement.className,r.width,r.height,s.width,Math.abs(s.x+s.width/2-r.x-r.width/2)+Math.abs(s.y+s.height/2-r.y-r.height/2),getComputedStyle(b).overflow]})",
    );
    log("GEOMETRY " + JSON.stringify(covers));
    assert.ok(covers.some((x) => x[0] === "checkThumb" && x[1] > 0));
    for (const [, w, h, a, off, overflow] of covers)
      if (w && h) {
        assert.ok(off < 1 && a <= Math.min(w, h) + 1 && overflow === "hidden");
        if (w >= 32 && w <= 48) assert.ok(a >= 14 && a <= 18);
      }
    await snap("review182", "body");
    await action("#generationReview [value=go]");
    await wait("$('.generationLive')?.textContent.includes('37%')", 150);
    assert.ok(
      await ev(
        "queueBody().includes('37%') && $('.wbBadge').textContent.includes('37%') && $('.shotNode [data-act=send]').disabled",
      ),
    );
    assert.ok(
      await ev(
        "getComputedStyle($('.rendering .wbBadge')).display==='none' && $('.rendering .flowBusy b').textContent.includes('37%') && !$('.rendering .playTag')",
      ),
    );
    await snap("busy182", "body");
    await wait("list(selected()).at(-1)?.result", 150);
    assert.equal(privateUploads - startPut, 8);
    assert.equal(publicUploads, startPublic);
    assert.equal(submits - startPosts, 1);
    assert.equal(calls.at(-1).content.length, 8);
    await ev("versionPanel(selected().id);void 0");
    await ev(
      "many('[data-act=rerunWB]').find(b=>b.textContent.includes('720p')).click();void 0",
    );
    await wait("$('#generationReview')");
    assert.ok(
      await ev(
        "$('#toast').textContent.includes('重新生成') && $('#toast').textContent.includes('720p') && $('.shotNode [data-act=send]').disabled",
      ),
    );
    await action("#generationReview [value=go]");
    await wait("list(selected()).filter(t=>t.result).length===2");
    assert.equal(privateUploads - startPut, 8);
    assert.equal(submits - startPosts, 2);
    log(
      "PASS 7 PNG + MP4 / 8 signed PUT + verified reads / card click / 37% badge inspector queue / 720p rerun + cache + history",
    );
    const doomed = await ev("P().id");
    await ev(
      "state.projects.find(p=>p.mode==='canvas'&&p!==P()).draft.refs.push(selected().d.refs[0]);save()",
    );
    const keep = await ev("selected().d.refs[0]");
    const gone = await ev("list(selected()).map(t=>asset(t.result).blob)");
    const removeActive = async (deep) => {
      await action(".line.active [data-act=delete]");
      await wait("$('#purgeProject')");
      assert.ok(
        await ev(
          "!$('#purgeProject').checked && $('.removeProject [value=yes]').textContent==='删除项目'",
        ),
      );
      if (deep) {
        await ev("$('#purgeProject').click();void 0");
        await delay(200);
        log(
          await ev(
            "$('.removeProject [value=yes]').textContent+' '+getComputedStyle($('.removeProject [value=yes]')).backgroundColor",
          ),
        );
        assert.ok(
          await ev(
            "$('.removeProject [value=yes]').textContent==='彻底删除'&&getComputedStyle($('.removeProject [value=yes]')).backgroundColor==='rgb(196, 41, 62)'",
          ),
        );
        await snap("delete182", "body");
      }
      await ev("$('.removeProject [value=yes]').click();void 0");
      await wait("!working");
      log("DELETE " + (await ev("$('#toast').textContent")));
    };
    await removeActive(true);
    assert.ok(
      await ev(
        "!state.projects.some(p=>p.id==='" +
          doomed +
          "') && !db.tasks.some(t=>t.project==='" +
          doomed +
          "') && !!asset('" +
          keep +
          "') && $('#toast').textContent.includes('共用')",
      ),
    );
    for (const rel of gone)
      assert.ok(!fs.existsSync(path.join(dir, "media", rel)));
    await ev("state.current.canvas='" + pid + "';render();save()");
    const totals = await ev("[db.tasks.length,db.assets.length]");
    await removeActive(false);
    assert.deepEqual(await ev("[db.tasks.length,db.assets.length]"), totals);
    assert.ok(await ev("!state.projects.some(p=>p.id==='" + pid + "')"));
    log(
      "PASS permanent vs ordinary project deletion, two versions removed, shared reference retained",
    );
    await ev("(" + stress180.toString() + ")()");
    log(
      "loaded " +
        (await ev(
          "JSON.stringify([document.visibilityState,many('.node').length,!!window.requestAnimationFrame])",
        )),
    );
    await wait(
      "many('.world .node img.still').filter(x=>x.naturalWidth>0).length===40",
      600,
    );
    log("PASS 40 covers loaded before sampling");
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
      const p = P(),
        sampleVideos = db.assets.filter((f) => f.type === "video");
      p.nodes = [];
      p.edges = [];
      p.sel = null;
      p.x = 20;
      p.y = 22;
      p.z = 0.5;
      for (let i = 0; i < 40; i++) {
        const node = {
          id: uid(),
          asset: sampleVideos[i % sampleVideos.length].id,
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
      window.tracing = true;
      savedCount = paints = 0;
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
      window.tracing = false;
      const during = savedCount,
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
      zoom(0.46 / p.z, 236, 320);
      await tick();
      const detail =
        P().z >= 0.45 && !$(".plane").classList.contains("overview");
      zoom(0.44 / p.z, 236, 320);
      await tick();
      const lod =
        detail && P().z < 0.45 && $(".plane").classList.contains("overview");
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

