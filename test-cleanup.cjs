const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  { randomUUID: id } = require("node:crypto"),
  cleanup = require("./app/project-cleanup");
function fixture(t) {
  const parent = fs.mkdtempSync(path.join(process.cwd(), "pm182-")),
    root = path.join(parent, "media"),
    pid = id(),
    other = id(),
    folder = "测试_" + pid.slice(0, 8);
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const ui = {
      projects: [
        { id: pid, nodes: [] },
        { id: other, nodes: [], draft: { refs: [] } },
      ],
    },
    assets = [],
    tasks = [];
  const { filename } = require("./app/vault").store(root, () => assets);
  function write(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "data");
    return file;
  }
  function add(project = pid) {
    const f = { id: id(), ext: "png", project };
    f.blob = project + "/image/" + f.id + ".png";
    assets.push(f);
    write(filename(f));
    return f;
  }
  const base = path.join(root, "projects", folder),
    external = path.join(parent, "manual");
  const input = {
    pid,
    ui,
    root,
    filename,
    assets,
    tasks,
    folders: { [pid]: folder },
    commit: (r) => (input.result = r),
  };
  return {
    input,
    other,
    pid,
    folder,
    root,
    assets,
    tasks,
    ui,
    filename,
    write,
    add,
    base,
    external,
  };
}
test("remove owned media, versions, thumbnails, nested exports, preserve unrelated files", (t) => {
  const { input, base, root, pid, add, write, filename, external, tasks } =
    fixture(t);
  const a = add();
  input.ui.usage = { [a.id]: Date.now() };
  a.hash = "a".repeat(64);
  const thumb = write(path.join(root, "thumbs", a.hash + ".png"));
  write(path.join(base, "exports", "a", "sample.csv"));
  write(path.join(base, "videos", "a.mp4"));
  tasks.push({ id: id(), project: pid, result: a.id, saved: write(external) });
  assert.deepEqual(cleanup(input), { count: 4, failed: 0, shared: 0 });
  for (const f of [thumb, filename(a), base, path.join(root, pid)])
    assert.ok(!fs.existsSync(f));
  assert.ok(fs.existsSync(external));
  assert.deepEqual(input.result.tasks, []);
  assert.deepEqual(input.result.assets, []);
});
test("retain public, shared blobs, shared hashes, draft, resource, product, task and clone references", (t) => {
  const { input, ui, assets, tasks, pid, other, root, write, add, filename } =
    fixture(t);
  const all = Array.from({ length: 6 }, () => add()),
    pub = add("public");
  ui.projects[0].nodes.push({ asset: pub.id });
  const p = ui.projects[1];
  p.draft.refs.push(all[0].id);
  p.resources = [{ file: all[1].id }];
  ui.products = [{ media: [all[2].id] }];
  tasks.push({ project: other, id: id(), d: { refs: [all[3].id] } });
  const original = id();
  tasks.push({
    project: pid,
    id: original,
    result: all[4].id,
    d: { refs: [] },
  });
  p.nodes.push({ origin: original });
  const same = { ...all[5], id: id(), project: other };
  assets.push(same);
  const gone = add();
  gone.hash = pub.hash = "b".repeat(64);
  const thumb = write(path.join(root, "thumbs", gone.hash + ".png"));
  const report = cleanup(input);
  assert.equal(report.count, 1);
  assert.ok(fs.existsSync(thumb));
  for (const f of [...all, pub]) assert.ok(fs.existsSync(filename(f)));
  assert.ok(!input.result.tasks.some((x) => x.project === pid));
  assert.ok(input.result.assets.includes(pub));
});
test("rollback on database failure", (t) => {
  const { input, add, filename } = fixture(t),
    f = add();
  input.commit = () => {
    throw Error("rollback");
  };
  assert.throws(() => cleanup(input), /rollback/);
  assert.equal(fs.readFileSync(filename(f), "utf8"), "data");
});
test("reject traversal, junction, foreign folder and out-of-root export", (t) => {
  const { input, add, write, external, root, pid, filename, folder, other } =
      fixture(t),
    a = add();
  write(path.join(external, "test"));
  input.folders[pid] = "../manual";
  assert.throws(() => cleanup(input));
  input.folders[pid] = folder;
  input.outputs = [{ base: root, file: path.join(external, "test") }];
  assert.throws(() => cleanup(input));
  input.outputs = [];
  input.folders[other] = folder;
  assert.throws(() => cleanup(input));
  delete input.folders[other];
  const link = path.join(root, pid, "link");
  fs.symlinkSync(
    external,
    link,
    process.platform === "win32" ? "junction" : "dir",
  );
  assert.throws(() => cleanup(input));
  fs.unlinkSync(link);
  assert.ok(fs.existsSync(filename(a)));
  assert.ok(fs.existsSync(path.join(external, "test")));
});
test("delete only registered unchanged exports within dedicated project folders", (t) => {
  const { input, external, folder, write } = fixture(t);
  const dir = path.join(
    external,
    "projects",
    folder,
    "exports",
    "采用版-123456",
  );
  const registered = write(path.join(dir, "shot.mp4")),
    extra = write(path.join(dir, "personal.txt"));
  const st = fs.statSync(registered);
  input.outputs = [
    { base: external, file: registered, size: st.size, time: st.mtimeMs },
  ];
  assert.equal(cleanup(input).count, 1);
  assert.ok(!fs.existsSync(registered));
  assert.ok(fs.existsSync(extra));
});
test("recognize only app-generated 1.8.1 exports under the exact project directory",t=>{
 const {input,external,folder,write,add,filename}=fixture(t),a=add();
 a.hash=require("node:crypto").createHash("sha256").update("data").digest("hex");
 const dir=input.lastExport=path.join(external,"projects",folder,"exports","采用版-Q12345");
 fs.mkdirSync(dir,{recursive:true});
 require("./app/production").exportShots([{name:"测试",file:filename(a),ext:"png",prompt:"提示",voice:"",seconds:1}],dir);
 const personal=write(path.join(dir,"personal.png"));
 assert.equal(cleanup(input).count,4);
 assert.deepEqual(fs.readdirSync(dir),[path.basename(personal)])
})
