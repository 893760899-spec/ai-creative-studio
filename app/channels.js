const { check, request } = require("./api");
function profile(x) {
  check(
    ["openai", "chat", "gemini", "async", "seedance"].includes(x.protocol),
    "请选择已核对的协议",
  );
  check(
    /^[\w][\w./:-]{0,118}$/.test(x.id) &&
      !x.id.includes("..") &&
      !["constructor", "__proto__", "prototype"].includes(x.id),
    "模型 ID 无效",
  );
  const sizes = String(x.sizes || "")
    .split(/[,，\s]+/)
    .filter(Boolean);
  check(
    sizes.every((t) => ["1K", "2K", "4K"].includes(t)),
    "仅填写已核对的 1K、2K、4K",
  );
  const max = Number(x.max || 0);
  check(Number.isInteger(max) && max >= 0 && max <= 16, "参考图上限 0–16");
  return {
    protocol: x.protocol,
    sizes,
    max,
    alias: String(x.alias || "").slice(0, 50),
    confirmed: x.confirmed === true,
  };
}
function validate(d, profile) {
  if (!profile) return;
  check(profile.confirmed, "模型协议待核对");
  if (d.type === "video") {
    check(profile.protocol === "seedance", "需要视频协议");
    return;
  }
  check(d.refs.length <= profile.max, "超出当前模型的参考图能力");
  check(
    !profile.sizes.length ||
      profile.sizes.includes(d.imageSize || profile.sizes[0]),
    "请选择模型支持的分辨率",
  );
}
function packet(profile, d, body, files) {
  const prompt = body.prompt,
    model = d.model,
    size = d.imageSize || profile.sizes[0];
  const aspect = d.shape && d.shape !== "auto" ? d.shape : undefined;
  const parts = files.map((f) => ({
    mimeType: "image/" + (f.ext === "jpg" ? "jpeg" : f.ext),
    data: f.data.toString("base64"),
  }));
  if (profile.protocol === "gemini") {
    return [
      "/models/" +
        encodeURIComponent(model.replace(/^models\//, "")) +
        ":generateContent",
      {
        contents: [
          {
            role: "user",
            parts: [
              ...parts.map((inlineData) => ({ inlineData })),
              { text: prompt },
            ],
          },
        ],
        generationConfig: {
          responseModalities: ["TEXT", "IMAGE"],
          imageConfig: { aspectRatio: aspect, imageSize: size },
        },
      },
    ];
  }
  if (profile.protocol === "chat") {
    const content = parts.map((x) => ({
      type: "image_url",
      image_url: { url: "data:" + x.mimeType + ";base64," + x.data },
    }));
    return [
      "/chat/completions",
      {
        model,
        stream: false,
        messages: [
          {
            role: "user",
            content: [...content, { type: "text", text: prompt }],
          },
        ],
        ...(size || aspect
          ? { image_config: { image_size: size, aspect_ratio: aspect } }
          : {}),
      },
    ];
  }
  return [
    "/images/generations",
    {
      ...body,
      async: true,
      ...(size ? { image_size: size } : {}),
      ...(parts.length
        ? {
            images: parts.map(
              (x) => "data:" + x.mimeType + ";base64," + x.data,
            ),
          }
        : {}),
    },
  ];
}
function extract(r) {
  const msg = r.choices?.[0]?.message;
  const val =
    r.candidates?.[0]?.content?.parts?.find((x) => x.inlineData)?.inlineData
      .data ||
    r.data?.[0]?.b64_json ||
    r.result?.data?.[0]?.b64_json;
  if (val) return val;
  const text = msg?.images?.[0]?.image_url?.url || msg?.content;
  return (typeof text === "string" ? text : JSON.stringify(text || "")).match(
    /data:image\/(?:png|jpg|jpeg|webp);base64,([A-Za-z0-9+/=]+)/,
  )?.[1];
}
async function image(t, key, endpoint, q, files, update, phase) {
  let r;
  if (!t.remote) {
    const [url, body] = packet(t.profile, t.d, q, files);
    r = await request(key, url, body, endpoint);
    if (t.profile.protocol === "async" && !extract(r)) {
      check(/^[\w-]{1,180}$/.test(r.id || r.task_id || ""), "未返回任务编号");
      t.remote = r.id || r.task_id;
      update(t, "排队中");
    }
  }
  if (t.remote) {
    phase("query", "图片进度查询");
    for (let i = 0; i < 120; i++) {
      r = await request(key, "/images/tasks/" + t.remote, undefined, endpoint);
      if (extract(r)) break;
      check(
        ["queued", "running", "pending", "processing"].includes(r.status),
        "请核对原图片任务",
      );
      update(t, "生成中");
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
  return { data: [{ b64_json: extract(r) }] };
}
module.exports = { profile, validate, packet, extract, image };
