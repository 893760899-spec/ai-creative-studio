// Shared product, project and media index. Each row tracks a logical asset, not a disk path.
const Catalog = (() => {
  const fields = {
    商品名: "name",
    商品编码: "sku",
    规格: "spec",
    包装版次: "pack",
    卖点: "points",
    构图: "frame",
    禁用词: "forbid",
  };
  const baseTemplate =
    "以参考图为准，为{{商品名}}（{{规格}}）拍摄产品展示。\n{{构图}}。保持包装造型、颜色和标签文字完整。";
  const norm = (x) =>
    String(x || "")
      .normalize("NFKC")
      .toLowerCase();
  const format = (x) =>
    [x.name, x.sku, x.spec, x.pack].filter(Boolean).join(" · ");
  function expand(pattern, values) {
    const text = pattern.replace(/\{\{([^{}\n]+)\}\}/g, (_, field) => {
      const v = Object.hasOwn(fields, field) && values[fields[field]]?.trim();
      if (!v) throw Error("模板还需要填写「" + field + "」");
      return v;
    });
    if (/\{\{|\}\}/.test(text) || !text.trim())
      throw Error("请检查模板变量或空白提示词");
    return text;
  }
  function validateTemplate(d) {
    if (/\{\{[^}]+\}\}/.test(d.prompt || ""))
      throw Error("请先在商品档案中填写模板变量");
    if (!d.product) return;
    if (!d.product.sku?.trim() || !d.product.spec?.trim())
      throw Error("商品编码和规格不能为空");
    expand(d.product.template, d.product);
    if (!d.refs.includes(d.product.main))
      throw Error("主参考已移除，请重新套用商品或解除绑定");
  }
  function index(state, db) {
    const byId = new Map(),
      copies = new Map(),
      disk = new Map();
    let logical = 0;
    for (const f of db.assets) {
      const bytes = f.bytes || 0;
      logical += bytes;
      disk.set(f.blob || f.id + "." + f.ext, bytes);
      if (f.hash) copies.set(f.hash, (copies.get(f.hash) || 0) + 1);
      byId.set(f.id, {
        f,
        products: [],
        used: new Map(),
        terms: [f.name, ...(f.labels || [])],
        last: Math.max(f.lastUsed || 0, state.usage?.[f.id] || 0),
        source: f.source || "local",
      });
    }
    const projects = new Map(state.projects.map((p) => [p.id, p]));
    function use(k, p, where) {
      const x = byId.get(k);
      if (!x || !p) return;
      if (!x.used.has(p.id)) {
        x.used.set(p.id, new Set());
        x.terms.push(p.name);
      }
      x.used.get(p.id).add(where);
    }
    function draft(d, p, where) {
      for (const field of ["refs", "paused", "videoRefs", "imageRefs"])
        for (const k of d?.[field] || []) use(k, p, where);
    }
    for (const p of state.projects) {
      for(const a of p.resources||[]) use(a.file,p,"项目资产 · "+a.role_name)
      draft(p.draft, p, "草稿");
      draft(p.backup, p, "上份草稿");
      for (const n of p.nodes) {
        if (n.asset) use(n.asset, p, "画布素材");
        else
          draft(n.d, p, "镜头 " + n.order + (n.title ? " · " + n.title : ""));
      }
    }
    const versions = new Map();
    for (const t of db.tasks) {
      const p = projects.get(t.project),
        x = byId.get(t.result);
      if (x) {
        x.source = "generated";
        use(t.result, p, "生成作品");
        versions.set(t.id, t.result);
      }
      draft(t.d, p, "历史参考");
      for (const k of t.d.refs || []) {
        const r = byId.get(k);
        if (r) r.last = Math.max(r.last, t.created || 0);
      }
    }
    for (const p of state.projects)
      for (const n of p.nodes) {
        if (n.adopt || n.origin)
          use(
            versions.get(n.adopt || n.origin),
            p,
            "镜头 " + n.order + (n.title ? " · " + n.title : "") + " 成品",
          );
      }
    for (const product of state.products || [])
      for (const k of product.media) {
        const x = byId.get(k);
        if (!x) continue;
        x.products.push(product);
        x.terms.push(format(product), product.tags, product.points);
      }
    const rows = Array.from(byId.values());
    for (const x of rows) {
      x.terms = norm(x.terms.join(" "));
      x.copies = copies.get(x.f.hash) || 1;
    }
    return {
      rows,
      byId,
      logical,
      physical: [...disk.values()].reduce((a, b) => a + b, 0),
      unique: disk.size,
    };
  }
  function filter(
    index,
    { tab, query = "", source, project, product, sort, period },
  ) {
    const qs = norm(query).trim().split(/\s+/).filter(Boolean),
      since = period ? Date.now() - Number(period) * 86400000 : 0;
    const result = index.rows.filter(
      (x) =>
        (tab === "trash"
          ? x.f.trash
          : !x.f.trash && (!tab || x.f.type === tab)) &&
        (!source ||
          (source === "copies" ? x.copies > 1 : x.source === source)) &&
        (!project || x.used.has(project)) &&
        (!product || x.products.some((p) => p.id === product)) &&
        x.last >= since &&
        qs.every((q) => x.terms.includes(q)),
    );
    if (sort === "recent") result.sort((a, b) => b.last - a.last);
    if (sort === "name")
      result.sort((a, b) => a.f.name.localeCompare(b.f.name, "zh"));
    if (sort === "size") result.sort((a, b) => b.f.bytes - a.f.bytes);
    return result;
  }
  return {
    fields,
    baseTemplate,
    format,
    expand,
    validateTemplate,
    index,
    filter,
    norm,
  };
})();
if (typeof module !== "undefined") module.exports = Catalog;
