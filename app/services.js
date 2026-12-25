// The renderer receives endpoint labels and allowed models, never encrypted or plain keys.
const { randomUUID } = require("node:crypto");
const api = require("./api");
const { check } = api;
const kinds = ["video", "image"];
function endpoint(value) {
  let url;
  const v = String(value || "").trim();
  try {
    url = new URL(v);
  } catch {
    throw Error("请填写完整的 HTTPS 服务地址");
  }
  check(
    url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !/[?#\\\s]/.test(v) &&
      !/(?:^|\/)(?:sk-|AKID)[^/]{10,}/i.test(url.pathname) &&
      v.length <= 512,
    "仅支持 HTTPS 接口根地址，不能包含凭据、参数或锚点",
  );
  const path = url.pathname
    .replace(/\/+$/, "")
    .replace(/\/(?:models|images\/(?:edits|generations)|videos)$/, "");
  return url.origin + (path || "/v1");
}
function services(stored, legacy, vault, persist, inUse) {
  let state = stored || {
    list: [
      { id: "original", name: "默认站点", base: api.base, keys: legacy || {} },
    ],
    active: { video: "original", image: "original" },
  };
  if (!stored) persist(state);
  const find = (id) => state.list.find((x) => x.id === id);
  const selected = (kind) => find(state.active[kind]);
  const publicInfo = () => ({
    services: state.list.map((s) => ({
      id: s.id,
      name: s.name,
      base: s.base,
      keys: Object.fromEntries(
        Object.entries(s.keys).map(([k, v]) => [
          k,
          {
            models: v.models,
            directory: v.directory || v.models,
            profiles: v.profiles || {},
            offline: !!v.offline,
            verified: v.verified,
            custom: v.custom || [],
            label: v.label,
            backups: (v.backups || []).map((b) => b.label),
          },
        ]),
      ),
    })),
    active: { ...state.active },
  });
  function key(kind, site = state.active[kind]) {
    const data = find(site)?.keys[kind];
    check(data, "请在 API 设置中配置原站点的密钥");
    return vault.decryptString(Buffer.from(data.secret, "base64"));
  }
  function route(kind, site = state.active[kind]) {
    const item = find(site);
    check(item?.keys[kind], "请检查原站点及密钥，任务不会转发至其他站点");
    return {
      id: item.id,
      name: item.name,
      base: item.base,
      verified: item.keys[kind].verified,
    };
  }
  async function change({
    action,
    site,
    name,
    base,
    kind,
    clear,
    slot,
    label,
    value = "",
    custom,
    profile,
    offline = false,
  }) {
    const next = structuredClone(state);
    const row = next.list.find(
      (x) => x.id === (site || next.active[kind] || next.list[0]?.id),
    );
    if (action === "new" || action === "edit") {
      const label = String(name || "").trim(),
        dest = endpoint(base);
      check(
        label && label.length <= 32 && !/[\x00-\x1f]/.test(label),
        "请填写不超过 32 字的站点名称",
      );
      check(
        !next.list.some((x) => x.name === label && x.id !== site),
        "站点名称已存在，可为不同密钥设置不同名称",
      );
      if (action === "new") {
        const id = randomUUID();
        next.list.push({ id, name: label, base: dest, keys: {} });
        for (const k of kinds) next.active[k] ??= id;
      } else {
        check(row && site, "找不到站点");
        if (dest !== row.base)
          check(
            !Object.keys(row.keys).length && !inUse(site),
            "请先移除该站密钥并处理未完成任务，或新增另一个站点",
          );
        row.name = label;
        row.base = dest;
      }
    } else {
      check(row, "站点不存在");
      if (action === "remove") {
        check(site && !inUse(site), "此站点仍有未完成任务，请处理后再删除");
        next.list = next.list.filter((s) => s.id !== site);
        for (const k of kinds)
          if (next.active[k] === site) delete next.active[k];
      } else {
        check(kinds.includes(kind), "请选择图片或视频");
        if (action === "profile") {
          const a = row.keys[kind];
          check(a && !inUse(row.id, kind), "先保存密钥并等待当前任务完成");
          const settings = require("./channels").profile(profile);
          check(
            (kind === "video") === (settings.protocol === "seedance"),
            "协议类型不符",
          );
          a.profiles ??= {};
          a.profiles[profile.id] = settings;
          a.models = a.models.filter((x) => x !== profile.id);
          if (settings.confirmed) {
            if (profile.first) a.models.unshift(profile.id);
            else a.models.push(profile.id);
          }
        } else if (action === "activate") {
          check(row.keys[kind], "请先验证该类密钥");
          next.active[kind] = row.id;
        } else if (action === "swap" || action === "forget") {
          const now = row.keys[kind],
            list = now.backups;
          check(Number.isInteger(slot) && list?.[slot], "请重新选择密钥");
          const [other] = list.splice(slot, 1);
          if (action === "swap") {
            check(!inUse(row.id, kind), "请先完成当前任务");
            delete now.backups;
            list.push(now);
            row.keys[kind] = { ...other, backups: list };
          }
        } else if (clear) {
          check(!inUse(row.id, kind), "该密钥仍有未完成任务，暂不能移除");
          const list = row.keys[kind]?.backups || [];
          if (list.length) row.keys[kind] = { ...list.shift(), backups: list };
          else delete row.keys[kind];
        } else {
          check(vault.isEncryptionAvailable(), "本机加密不可用");
          const raw = String(value)
            .trim()
            .replace(/^Bearer\s+/i, "")
            .trim();
          check(!raw || !inUse(row.id, kind), "任务未完成，暂不能更换密钥");
          const k = raw || (row.keys[kind] ? key(kind, row.id) : "");
          check(/^[!-~]{1,4096}$/.test(k), "请输入个人密钥");
          const ids =
            custom === undefined
              ? row.keys[kind]?.custom || []
              : [
                  ...new Set(
                    String(custom)
                      .split(/[,，\s]+/)
                      .filter(Boolean),
                  ),
                ];
          check(
            ids.length <= 50 &&
              ids.every((m) => /^[a-zA-Z0-9][a-zA-Z0-9.\/_:-]{0,119}$/.test(m)),
            "请填写有效的模型 ID，多个 ID 用逗号分隔",
          );
          const reply = offline
            ? { data: [] }
            : await api.request(k, "/models", undefined, row.base);
          check(Array.isArray(reply?.data), "未收到模型列表，请检查兼容性");
          const allowed = new Set(
            reply.data.map((x) => (typeof x === "string" ? x : x?.id)),
          );
          check(
            ids.every((x) => allowed.has(x)),
            "自定义模型不在该密钥的模型列表内，请核对 ID",
          );
          const profiles =
            raw && row.keys[kind] && key(kind, row.id) !== k
              ? {}
              : row.keys[kind]?.profiles || {};
          const models = [...new Set([...api.models[kind], ...ids])].filter(
            (x) => allowed.has(x),
          );
          for (const [id, p] of Object.entries(profiles)) {
            const i = models.indexOf(id);
            if (i >= 0 && !p.confirmed) models.splice(i, 1);
            if (i < 0 && p.confirmed) models.push(id);
          }
          const prev = row.keys[kind],
            backups = prev?.backups || [];
          const fresh = raw && prev && key(kind, row.id) !== k;
          if (fresh) {
            check(
              !backups.some(
                (b) =>
                  vault.decryptString(Buffer.from(b.secret, "base64")) === k,
              ),
              "已有该密钥，请直接切换",
            );
            delete prev.backups;
            backups.push(prev);
          }
          row.keys[kind] = {
            backups,
            account: fresh || !prev?.account ? randomUUID() : prev.account,
            label:
              fresh || !prev
                ? String(
                    label || "密钥 " + Date.now().toString().slice(-6),
                  ).slice(0, 24)
                : prev.label,
            models,
            profiles,
            directory: [...allowed].filter(
              (x) => typeof x === "string" && x.length <= 180,
            ),
            offline,
            custom: ids,
            verified: offline ? null : Date.now(),
            secret: vault.encryptString(k).toString("base64"),
          };
          if (!next.list.find((x) => x.id === next.active[kind])?.keys[kind])
            next.active[kind] = row.id;
        }
      }
    }
    persist(next);
    state = next;
  }
  return { key, route, publicInfo, change, selected, find };
}
module.exports = { services, endpoint };
