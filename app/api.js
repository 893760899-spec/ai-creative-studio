const base = "https://api.example.com/v1";
const models = {
  video: ["seedance-2.6-flash", "seedance-2.6"],
  image: ["", "-c", "-flare-c", "-sunburst-c", "-flare-g", "-sunburst-g"].map(
    (x) => "gpt-image-2.6" + x,
  ),
};
function check(ok, msg) {
  if (!ok) throw Error(msg);
}
function payload(d, files, allowed = models[d.type]) {
  let { model, prompt, seconds, ratio, resolution, mode } = d;
  check(
    allowed?.includes(model) && prompt?.trim(),
    "请选择已授权的模型并输入提示词",
  );
  let body = { model, prompt };
  if (d.type === "image") {
    if (d.imageMode === "edit") {
      check(
        files.length >= 1 && files.length <= 16,
        "图生图需要 1–16 张参考图",
      );
      check(
        files.every(
          (f) =>
            f.type === "image" &&
            ["png", "jpeg", "jpg", "webp"].includes(f.ext),
        ),
        "仅支持 PNG、JPEG、WebP 图片",
      );
    } else check(!files.length, "文生图不能带参考素材");
    Object.assign(body, { n: 1, response_format: "b64_json" });
    if (model === "gpt-image-2.6") body.quality = "standard";
    if (d.size) {
      check(/^\d{2,5}x\d{2,5}$/.test(d.size), "尺寸格式应为宽x高");
      body.size = d.size;
    }
  } else {
    const flash = model.endsWith("flash"),
      count = (t) => files.filter((f) => f.type === t).length;
    const i = count("image"),
      v = count("video"),
      a = count("audio");
    check(
      i <= (flash ? 10 : 30) && v <= (flash ? 5 : 10) && a <= (flash ? 5 : 10),
      "超过该模型的参考素材数量限制",
    );
    check(
      ["reference", "frames", "edit", "extend"].includes(mode),
      "模式不支持",
    );
    if (mode === "frames")
      check(
        i >= 1 && i <= 2 && !a && !v,
        "按顺序选择首帧和可选尾帧，只能使用图片",
      );
    if (["edit", "extend"].includes(mode)) check(v, "编辑或延长需要参考视频");
    check(
      Number.isInteger(seconds) &&
        ((seconds >= 4 && seconds <= 30) ||
          (seconds === -1 && v && mode !== "extend")),
      "请选择 4–30 秒，自动时长需要参考视频且不能用于延长",
    );
    check(
      ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"].includes(ratio) &&
        ((model === "seedance-2.6-flash" && resolution === "480p") ||
          ["720p", "1080p"].includes(resolution) ||
          (!flash && resolution === "4k")),
      "画幅或分辨率不支持",
    );
    Object.assign(body, {
      seconds,
      ratio,
      resolution,
      generate_audio: !!d.audio,
    });
    if (files.length)
      body.content = files.map((f, n) => {
        if (f.file_id && /^[\w-]{1,160}$/.test(f.file_id))
          return {
            type: f.type + "_file",
            role: require("./references").role(mode, f.type, n),
            file_id: f.file_id,
          };
        let type = f.type + "_url",
          role = require("./references").role(mode, f.type, n);
        check(
          /^https:\/\/[^\s]+$/.test(f.url) && f.url.length <= 4096,
          "素材链接无效",
        );
        return { type, role, [type]: { url: f.url } };
      });
    if (v) body.omni_reference_task_type = mode;
  }
  check(
    Buffer.byteLength(JSON.stringify(body)) <= 262144,
    "请求超过 256 KiB，请缩短提示词或减少素材",
  );
  return body;
}
async function edits(fields, files, endpoint = base) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
  for (const [i, file] of files.entries()) {
    const mime = file.ext === "jpg" ? "jpeg" : file.ext;
    form.append(
      files.length === 1 ? "image" : "image[]",
      new Blob([file.data], { type: "image/" + mime }),
      "reference-" + (i + 1) + "." + file.ext,
    );
  }
  const req = new Request(endpoint + "/images/edits", {
    method: "POST",
    body: form,
  });
  const data = Buffer.from(await req.arrayBuffer());
  check(
    data.length <= 100000000,
    "图生图请求总大小超过 100 MB，请减少图片或压缩后再试",
  );
  return { data, contentType: req.headers.get("content-type") };
}
async function request(key, path, body, endpoint = base, signal) {
  const edit = path === "/images/edits";

  const options = {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": edit ? body.contentType : "application/json",
    },
    body: edit ? body.data : body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(
      body || path.endsWith("content")
        ? 600000
        : path === "/models"
          ? 12000
          : 30000,
    ),
  };
  if (signal) options.signal = AbortSignal.any([signal, options.signal]);
  let r;
  try {
    r = await (path === "/models" ? fetch : require("./hosts").systemFetch)(
      endpoint + path,
      options,
    );
  } catch (e) {
    if (path !== "/models" || body || !process.versions.electron) throw e;
    try {
      r = await require("electron").net.fetch(endpoint + path, {
        ...options,
        signal: AbortSignal.timeout(15000),
        cache: "no-store",
        credentials: "omit",
      });
    } catch (second) {
      const code = e.cause?.code || e.name;
      const detail = second.message.match(/ERR_[A-Z_]+/)?.[0] || second.name;
      throw Error(
        "模型验证连接失败（" +
          code +
          " / " +
          detail +
          "），请检查服务地址、网络和系统代理",
      );
    }
  }
  if (!r.ok) {
    const err = await r.text().catch(() => "");
    if (
      /sensitive|moderation|policy_violation|unsafe|审核|违规|content.filter/i.test(
        err,
      )
    )
      throw Error(
        "HTTP " + r.status + " · 内容审核未通过，请检查人像授权、素材与提示词",
      );
    if (/insufficient|quota.exceeded|balance|余额不足/i.test(err))
      throw Error("HTTP " + r.status + " · 余额或额度不足，请检查账户");
    throw Error(
      "HTTP " +
        r.status +
        " · " +
        ({
          401: "请检查个人密钥",
          403: "无权限，请检查密钥分组",
          429: "请求过多，请稍后继续",
          400: "请检查参数与素材",
          402: "请检查余额",
          413: "图片过大",
          415: "不支持的图片格式",
        }[r.status] || "服务暂不可用"),
    );
  }
  if (path.endsWith("/content")) {
    check(/^video\/mp4/i.test(r.headers.get("content-type")), "未返回 MP4");
    const b = Buffer.from(await r.arrayBuffer());
    check(
      b.length > 100 && b.toString("ascii", 4, 8) === "ftyp",
      "视频内容无效",
    );
    return b;
  }
  try {
    return await r.json();
  } catch {
    throw Error("服务返回的内容不是有效 JSON，请检查代理或稍后重试");
  }
}

async function upload(...args) {
  return (await require("./hosts").upload(...args)).url;
}
module.exports = { edits, base, models, payload, request, upload, check };
