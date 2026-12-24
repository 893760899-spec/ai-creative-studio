// Shared by the editor and the Electron main process. Only the main process
// authorizes an upload. Text positions use the textarea's UTF-16 offsets.
const References = (() => {
  const labels = { image: "图片", video: "视频", audio: "音频" };
  const role = (mode, type, i) =>
    mode === "frames" ? ["first_frame", "last_frame"][i] : "reference_" + type;
  const frameName = { first_frame: "首帧", last_frame: "尾帧" };
  function list(d, lookup) {
    const counts = { image: 0, video: 0, audio: 0 };
    return d.refs.map((id, i) => {
      const f = lookup(id);
      const type = f?.type;
      const label = f ? labels[type] + ++counts[type] : "缺少素材";
      const alias = d.aliases?.[id] || label;
      const use = role(d.type === "video" ? d.mode : "reference", type, i);
      return {
        id,
        type,
        label,
        alias,
        role: use,
        position: i + 1,
        name: f?.name || "文件不存在",
        pinned: !!d.pins?.includes(id),
        frame: frameName[use] || "",
      };
    });
  }
  function rebase(d, text) {
    const old = d.prompt || "";
    let a = 0,
      b = 0;
    while (a < Math.min(old.length, text.length) && old[a] === text[a]) a++;
    while (
      b < Math.min(old.length, text.length) - a &&
      old.at(-1 - b) === text.at(-1 - b)
    )
      b++;
    d.bindings = (d.bindings || []).flatMap((t) => {
      const start =
        t.start + t.text.length <= a
          ? t.start
          : t.start >= old.length - b
            ? t.start + text.length - old.length
            : -1;
      return start >= 0 && text.startsWith(t.text, start)
        ? [{ ...t, start }]
        : [];
    });
    d.prompt = text;
  }
  function scan(d, items) {
    const pattern = /@@|@([\p{Script=Han}a-zA-Z0-9_-]+)/gu;
    const tokens = [],
      issues = [],
      prompt = d.prompt || "";
    const anchors = new Map((d.bindings || []).map((x) => [x.start, x]));
    let m,
      pos = 0,
      resolved = "";
    while ((m = pattern.exec(prompt))) {
      const start = m.index,
        word = m[1];
      if (!word) {
        resolved += prompt.slice(pos, start) + "@";
        pos = start + 2;
        continue;
      }
      if (
        start &&
        /[a-zA-Z0-9_.+-]/.test(prompt[start - 1]) &&
        /^[a-z0-9.-]+\.[a-z]{2,}/i.test(prompt.slice(start + 1))
      )
        continue;
      const binding = anchors.get(start);
      const matches = items.filter(
        (x) =>
          word.startsWith(x.alias) &&
          !(
            /[a-z0-9_-]$/i.test(x.alias) &&
            /^[a-z0-9_-]/i.test(word.slice(x.alias.length))
          ),
      );
      const exact = matches.filter((x) => x.alias === word);
      const bound = binding && prompt.startsWith(binding.text, start);
      let hit = bound
        ? items.find(
            (x) => x.id === binding.id && binding.text === "@" + x.alias,
          )
        : exact.length === 1
          ? exact[0]
          : matches.length === 1
            ? matches[0]
            : null;
      if (!hit) {
        const reason = bound
          ? "引用的素材已不在当前列表"
          : matches.length > 1
            ? "多个参考名称匹配"
            : "没有匹配的参考素材";
        issues.push({
          start,
          end: start + m[0].length,
          word,
          reason,
          ids: matches.map((x) => x.id),
        });
        continue;
      }
      const text = "@" + hit.alias;
      tokens.push({ id: hit.id, start, text });
      resolved +=
        prompt.slice(pos, start) +
        hit.label +
        (hit.alias === hit.label ? "" : "（" + hit.alias + "）");
      pos = start + text.length;
      pattern.lastIndex = pos;
    }
    return { tokens, issues, resolved: resolved + prompt.slice(pos) };
  }
  // Work backwards through the original tokens: a swap must not rewrite a
  // reference twice, nor touch the rest of a Chinese sentence.
  function rewrite(d, items, changes) {
    const { tokens, issues } = scan(d, items);
    // Preserve unresolved bindings, even if another asset takes the old number.
    for (const issue of issues) {
      const held = d.bindings?.find(
        (b) => b.start === issue.start && d.prompt.startsWith(b.text, b.start),
      );
      if (held) tokens.push(held);
    }
    tokens.sort((a, b) => a.start - b.start);
    let out = "",
      pos = 0;
    const bindings = [];
    for (const t of tokens) {
      out += d.prompt.slice(pos, t.start);
      const alias = changes.get(t.id);
      const text = alias === undefined ? t.text : alias ? "@" + alias : "";
      if (text) bindings.push({ id: t.id, start: out.length, text });
      out += text;
      pos = t.start + t.text.length;
    }
    d.prompt = out + d.prompt.slice(pos);
    d.bindings = bindings;
  }
  function sync(d, lookup) {
    d.aliases ??= {};
    const before = list(d, lookup),
      changes = new Map();
    for (const row of before) {
      if (!row.type) continue;
      const old = d.aliases[row.id];
      if (!old || new RegExp("^" + labels[row.type] + "[0-9]+$").test(old)) {
        if (old && old !== row.label) changes.set(row.id, row.label);
        d.aliases[row.id] = row.label;
      }
    }
    if (changes.size) rewrite(d, before, changes);
  }
  return { list, role, scan, rebase, rewrite, sync };
})();
if (typeof module !== "undefined") module.exports = References;
