const crypto = require("node:crypto");
const mac = (k, v) => crypto.createHmac("sha1", k).update(v).digest("hex");
function sign(c, path, method) {
  const host = c.bucket + ".cos." + c.region + ".myqcloud.com";
  const now = Math.floor(Date.now() / 1000),
    time = now - 30 + ";" + (now + 3600);
  const hash = crypto
    .createHash("sha1")
    .update(method + "\n" + path + "\n\nhost=" + host + "\n")
    .digest("hex");
  const sig = mac(mac(c.secret, time), "sha1\n" + time + "\n" + hash + "\n");
  return (
    "https://" +
    host +
    path +
    "?q-sign-algorithm=sha1&q-ak=" +
    c.id +
    "&q-sign-time=" +
    time +
    "&q-key-time=" +
    time +
    "&q-header-list=host&q-url-param-list=&q-signature=" +
    sig
  );
}
module.exports = async (
  c,
  data,
  ext,
  type,
  send = require("./hosts").systemFetch,
) => {
  if (
    !/^[a-z0-9-]+-\d+$/.test(c.bucket) ||
    !/^[a-z0-9-]+$/.test(c.region) ||
    !/^[a-zA-Z0-9]+$/.test(c.id) ||
    !c.secret
  )
    throw Error("请检查 COS 桶名、地域与密钥");
  const path = "/ai-studio/" + crypto.randomUUID() + "." + ext;
  const options = {
    redirect: "error",
    signal: AbortSignal.timeout(
      Math.min(
        120000,
        12000 + Math.max(0, Math.ceil(data.length / 1048576) - 1) * 1600,
      ),
    ),
  };
  const url = sign(c, path, "get");
  let step = "上传";
  try {
    const put = await send(sign(c, path, "put"), {
      ...options,
      method: "PUT",
      body: data,
      headers: { "Content-Type": type },
    });
    if (!put.ok) throw put.status;
    step = "回读校验";
    const res = await send(url, options);
    if (!res.ok) throw res.status;
    if (!Buffer.from(await res.arrayBuffer()).equals(data)) throw 0;
    return {
      site: "COS",
      url,
      until: Date.now() + 3500000,
      log: ["腾讯云 COS 已验证"],
    };
  } catch (e) {
    const reason =
      typeof e === "number"
        ? e
          ? "HTTP " + e
          : "内容不匹配"
        : require("./hosts").reason(e);
    throw Error(
      "腾讯云 COS · " + step + "失败 · " + reason + "。请检查地域、权限和网络",
    );
  }
};
