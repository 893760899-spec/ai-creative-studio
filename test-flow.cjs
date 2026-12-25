const test = require("node:test"),
  assert = require("node:assert/strict"),
  vm = require("node:vm");
function setup() {
  let id = 0;
  const noop = () => {};
  const c = {
    actions150: {},
    document: { addEventListener: noop },
    window: { addEventListener: noop },
    db: { tasks: [] },
    need: (ok, msg) => {
      if (!ok) throw Error(msg);
    },
    asset: () => ({ type: "image", width: 1, height: 1 }),
    uid: () => String(++id),
    shotsOf: (p) => p.nodes.filter((n) => n.d),
    shotId: (n) => n.id,
    cardWidth: () => 320,
    mediaWidth: () => 320,
    estimateHeight: () => 250,
  };
  vm.runInNewContext(
    require("fs").readFileSync(__dirname + "/app/flow.js", "utf8"),
    c,
  );
  return c;
}
const shot = (id, count) => ({
  id,
  d: {
    type: "video",
    ratio: "9:16",
    refs: Array.from({ length: count }, (_, i) => "image" + i),
  },
});
test("30 张参考图按泳道分列，延续镜头就近复用，反复整理不增殖", () => {
  const c = setup(),
    a = shot("A", 30),
    b = shot("B", 7),
    d = shot("D", 2);
  const p = { nodes: [a, b, d], edges: [["A", "B"]] };
  c.flowLayout(p);
  const ref = (s, i) => p.nodes.find((x) => x.id === s.sources["image" + i]);
  assert.ok(a.x < b.x && a.y === b.y && d.y > a.y);
  assert.ok(ref(a, 4).x < ref(a, 0).x && ref(a, 0).x < a.x);
  assert.ok(ref(b, 3).y < ref(b, 0).y && ref(b, 0).y < b.y);
  assert.notEqual(ref(a, 0), ref(b, 0));
  c.flowLayout(p);
  assert.equal(p.nodes.length, 42);
});
test("节点位置不决定方向，拒绝循环，断线不删节点", () => {
  const c = setup(),
    a = shot("A", 0),
    b = shot("B", 0);
  const p = { mode: "canvas", nodes: [a, b] };
  a.x = 900;
  b.x = 100;
  c.linkFlow(p, a, b);
  c.linkFlow(p, a, b);
  assert.equal(JSON.stringify(p.edges), '[["A","B"]]');
  assert.throws(() => c.linkFlow(p, b, a), /循环/);
  c.cutFlow(p, a, b);
  assert.equal(p.edges.length, 0);
  assert.equal(p.nodes.length, 2);
});

test("六图折叠不删除素材，邻近节点优先，显式指定优先于距离",()=>{
 const c=setup(),n=shot("A",6)
 Object.assign(c,{esc:String,canvasMedia:()=>"<img>",drawCard:o=>o.id+";"})
 const p={nodes:[n]}
 c.flowLayout(p)
 n.foldRefs=true
 const before=JSON.stringify(p)
 assert.match(c.flowDisplay(p),/^A;.*参考图组 · 6 张/)
 assert.equal(JSON.stringify(p),before)
 n.foldRefs=false
 assert.doesNotMatch(c.flowDisplay(p),/参考图组/)
 const near={id:"N",x:n.x-10,y:n.y,asset:"image0"}
 p.nodes.push(near)
 assert.notEqual(c.nearby(p.nodes,n,"image0"),near)
 delete n.sources.image0
 assert.equal(c.nearby(p.nodes,n,"image0"),near)
})

