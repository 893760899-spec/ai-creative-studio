const sites = [
  {
    name: "tmpfiles.org",
    domain: "tmpfiles.org",
    path: "/api/v1/upload",
    hours: 1,
    fields: { expire: "3600" },
  },
  {
    name: "Litterbox",
    domain: "litterbox.catbox.moe",
    path: "/resources/internals/api.php",
    hours: 1,
    field: "fileToUpload",
    fields: { time: "1h", reqtype: "fileupload" },
    download: "litter.catbox.moe",
  },
  {
    name: "Uguu",
    domain: "uguu.se",
    path: "/upload",
    hours: 3,
    field: "files[]",
  },
  { name: "tfLink", domain: "tmpfile.link", path: "/api/upload", hours: 168 },
];
const label = (s) =>
  s.name + "（" + (s.hours === 168 ? "7 天" : s.hours + " 小时") + "）";
const systemFetch = (url, opts) =>
  require("electron").net.fetch(url, {
    ...opts,
    credentials: "omit",
    cache: "no-store",
  });
const timeoutMs = (size) => 60000 + Math.ceil(size / 1048576) * 3000;
function reason(e) {
  const code =
    e.cause?.code ||
    e.code ||
    e.message?.match(/(?:UND_)?ERR_[A-Z_]+|ECONNRESET|HTTP \d{3}/)?.[0];
  if (
    typeof code === "string" &&
    /^(?:[A-Z][A-Z0-9_]{1,55}|HTTP [0-9]{3})$/.test(code)
  )
    return code;
  if (["TimeoutError", "AbortError"].includes(e.name))
    return "超时 (ETIMEDOUT)";
  if (e.name === "SyntaxError") return "E_BAD_JSON 返回非 JSON";
  return e.publicMessage || "E_NETWORK 连接或格式异常";
}
function ensure(ok, text) {
  if (!ok)
    throw Object.assign(Error(text), {
      publicMessage: text.startsWith("HTTP ") ? text : "E_RESPONSE " + text,
    });
}
async function attempt(
  site,
  bytes,
  ext,
  type,
  report = () => {},
  send = systemFetch,
) {
  const base = "https://" + site.domain;
  const controller = new AbortController();
  const timeout = timeoutMs(bytes.length);
  let expire;
  function reset() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      expire(Object.assign(Error(), { name: "TimeoutError" }));
      controller.abort();
    }, timeout);
  }
  let stage = "上传",
    timer;
  const change = (s) => {
    stage = s;
    report(site.name + " · " + s);
  };
  async function get(url, opts = {}) {
    reset();
    const r = await send(url, {
      ...opts,
      redirect: "error",
      signal: controller.signal,
    });
    ensure(r.ok, "HTTP " + r.status);
    return r;
  }
  async function perform() {
    change("上传");
    const form = new FormData();
    for (const [k, v] of Object.entries(site.fields || {})) form.append(k, v);
    form.append(
      site.field || "file",
      new Blob([bytes], { type }),
      "reference." + ext,
    );
    const endpoint = base + site.path;
    const request = new Request(endpoint, { method: "POST", body: form });
    const res = await get(endpoint, {
      method: "POST",
      body: Buffer.from(await request.arrayBuffer()),
      headers: {
        "Content-Type": request.headers.get("content-type"),
        "User-Agent": "AICreativeStudio/1.8.2",
      },
    });
    change("上传 · 解析直链");
    let link;
    if (site.name === "Litterbox") link = (await res.text()).trim();
    else {
      const raw = await res.json(),
        data = raw.data || raw;
      if (site.name === "tmpfiles.org") {
        const id = data.url?.match(
          /^https?:\/\/tmpfiles\.org\/([\w-]+\/[\w.-]+)$/,
        )?.[1];
        ensure(id, "无文件编号");
        const page = await (await get(base + "/" + id)).text();
        link = page
          .match(/https:\/\/tmpfiles\.org\/dl\/(?:[\w.-]+\/)?[\w-]+\/[\w.-]+/g)
          ?.find((x) => x.endsWith("/" + id));
      } else if (site.name === "Uguu") link = data.files?.[0]?.url;
      else link = data.downloadLinkEncoded || data.downloadLink;
    }
    ensure(link && link.length <= 4096, "未返回直链");
    const url = new URL(link),
      domain = site.download || site.domain;
    ensure(
      url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !url.port &&
        (url.hostname === domain ||
          (!site.download && url.hostname.endsWith("." + domain))),
      "直链域名异常",
    );
    change("验证 · 校验直链");
    const check = await get(url.href);
    ensure(
      check.headers
        .get("content-type")
        ?.toLowerCase()
        .startsWith(type.split("/")[0] + "/"),
      "非对应媒体类型",
    );
    let offset = 0;
    for await (const part of check.body) {
      ensure(
        bytes.subarray(offset, offset + part.length).equals(part),
        "文件不匹配",
      );
      offset += part.length;
    }
    ensure(offset === bytes.length && offset > 0, "内容不完整");
    return {
      url: url.href,
      site: site.name,
      until: start + site.hours * 3600000,
    };
  }
  const start = Date.now();
  try {
    return await Promise.race([
      new Promise((_, reject) => {
        expire = reject;
        reset();
      }),
      perform(),
    ]);
  } catch (e) {
    throw Error(site.name + " · " + stage + " · " + reason(e));
  } finally {
    clearTimeout(timer);
  }
}
async function upload(bytes, ext, type, report, allowed = sites, send) {
  const log = [];
  for (const site of allowed) {
    try {
      const result = await attempt(site, bytes, ext, type, report, send);
      log.push(site.name + " · 已验证");
      return { ...result, log };
    } catch (e) {
      log.push(e.message);
    }
  }
  throw Error(log.join(" / ") + "。未提交生成。");
}
module.exports = {
  timeoutMs,
  sites,
  label,
  attempt,
  upload,
  systemFetch,
  reason,
};
