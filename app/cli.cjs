const fs = require("fs"),
  net = require("net"),
  path = require("path"),
  crypto = require("crypto");
const definitions = {
  batch_ops:
    "一次执行 1–100 个画布操作，ops 为 {name,args} 数组，限 shot_create_full、shot_update、bind_asset、shot_clone、shot_batch_update、node_move、node_connect、node_disconnect、canvas_layout，失败整批回滚",
  shot_create_full:
    "单步建镜，传 shot_id、name、raw_prompt、refs、params、x、y",
  project_summary:
    "紧凑读取项目资产引用数与锁定态、分镜状态与版本、报错及预估花费",

  shot_delete: "删除分镜 shot_id，受保护时需 force:true",
  node_delete: "删除画布节点 node_id，受保护时需 force:true",
  asset_delete:
    "asset_id + version_id，permanent:true 永久删除，已引用需 force:true",
  cleanup_unadopted: "永久清理项目未引用且未采纳的视频历史",
  shot_clone: "按 shot_id 克隆分镜及输入",
  shot_batch_update: "shot_ids 和 params 批量修改参数",
  frame_extract: "task_id 或 shot_id，time 秒数或 tail，bind_next 可选",
  task_cancel: "停止本地任务 task_id，上游可能仍计费",
  task_retry_failed: "按当前草稿重试失败镜头，max_cost 可选，需本机确认",
  project_export_roughcut: "按泳道无损拼接已采纳视频，返回素材编号",
  submit_batch: "shot_ids，max_cost 预估人民币上限，本机确认",

  library_list:
    "全库只读目录，含未登记文件。按 next_offset 翻页，limit 最多 100。仅在开启全库权限后使用",
  library_search:
    "按 query 搜索文件名、标签、角色、商品或项目。可按 kind、category、project_id 过滤",
  library_get: "通过 file_id 读取文件身份和版本，不读取原件",
  library_preview: "用户开放缩略图后按 file_id 获取图片或系统支持的视频缩略图",
  project_list: "列出授权画布",
  project_create: "创建私有画布 name",
  project_get: "读取画布与版本",
  model_list: "当前模型目录",
  asset_list: "项目资产",
  asset_search: "按 query 搜索",
  asset_get: "读取 asset_id + version_id",
  asset_approve:
    "审核并锁定授权项目素材。传 asset_id 和 version_id，或传 items 数组批量审核具体版本。只审核素材，不采纳成片、不付费",
  asset_preview:
    "查看已授权项目内的图片或视频缩略图，传 asset_id 和 version_id",
  asset_attach:
    "全库预览已授权时按 file_id 引用到目标项目，可指定 asset_id、version_id、alias、category",
  asset_update:
    "修改项目素材元数据 role_name、description、purpose、tags、view_role。需 asset_id、version_id",
  asset_import: "导入收件箱文件 filename",
  bind_asset: "绑定 refs 到指定分镜",
  shot_import: "导入已分段剧本 shots 数组，或 script 按空行拆分",
  shot_adopt:
    "采纳已完成的分镜成片并同步给下一段。传 project_id、revision、shot_id、task_id（或 operation_id）。重复采纳同一版本不会取消。不会提交付费任务。",
  shot_recheck:
    "上游换版后核对引用，传 project_id、revision、shot_id；有 depends_on 时 task_id 指上游已采纳任务。不会提交生成。",
  shot_get: "读取分镜",
  shot_update: "修改分镜 raw_prompt、name、params 或 refs",
  node_connect: "连接 from 到 to",
  node_disconnect: "删除手工连线",
  node_move: "移动节点 x,y,width",
  canvas_layout: "自动整理画布",
  prepare_generation: "生成预检",
  plan_prepare: "预检并生成报价",
  review_request: "显示本机审核，不授权",
  review_status: "审核状态",
  submit_generation: "请求本机用户确认提交，不自动批准",
  task_status: "查询原任务",
  task_list: "项目任务",
  download_result: "查询已下载成品 ID 或恢复原任务",
  doctor: "诊断",
  get_capabilities: "版本与工具",
};
const tools = Object.entries(definitions).map(([name, description]) => ({
  name,
  description:
    description +
    "。写操作带 project_get 返回的 revision，按需填写 shot_id / operation_id。",
  inputSchema: {
    type: "object",
    properties: Object.fromEntries(
      "node_id voiceover file_id kind project_id revision operation_id task_id asset_id version_id filename category role_name alias tags view_role purpose description query shot_id name script raw_prompt from to"
        .split(" ")
        .map((k) => [k, { type: "string" }])
        .concat(
          ["x", "y", "width", "limit", "offset"].map((k) => [
            k,
            { type: "number" },
          ]),
          [
            [
              "shots",
              {
                type: "array",
                items: { type: "object", required: ["shot_id", "raw_prompt"] },
              },
            ],
            [
              "refs",
              {
                type: "array",
                items: {
                  type: "object",
                  required: ["asset_id", "version_id", "role", "order"],
                },
              },
            ],
            [
              "params",
              {
                type: "object",
                description:
                  "type, model, ratio, resolution, seconds, audio, mode, shape, imageSize",
              },
            ],
            [
              "items",
              {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    asset_id: { type: "string" },
                    version_id: { type: "string" },
                  },
                  required: ["asset_id", "version_id"],
                },
              },
            ],
            ["force", { type: "boolean" }],
            ["permanent", { type: "boolean" }],
            ["bind_next", { type: "boolean" }],
            ["time", { oneOf: [{ type: "number" }, { const: "tail" }] }],
            ["max_cost", { type: "number", minimum: 0 }],
            [
              "ops",
              {
                type: "array",
                minItems: 1,
                maxItems: 100,
                items: {
                  type: "object",
                  required: ["name", "args"],
                  properties: {
                    name: { type: "string" },
                    args: { type: "object" },
                  },
                },
              },
            ],
            ["shot_ids", { type: "array", items: { type: "string" } }],
            ["depends_on", { type: "object" }],
          ],
        ),
    ),
    required: name.startsWith("library_")
      ? ["library_get", "library_preview"].includes(name)
        ? ["file_id"]
        : []
      : [
            "project_list",
            "project_create",
            "doctor",
            "get_capabilities",
            "model_list",
          ].includes(name)
        ? []
        : ["project_id"],
  },
}));
const error = (message) => ({
  ok: false,
  code: "OFFLINE",
  message,
  retryable: true,
});
function receipt(r) {
  return {
    ...r,
    status: r.data?.status || (r.ok ? "ok" : "error"),
    asset_id: r.data?.asset_id ?? r.data?.result ?? null,
    next_action: r.ok
      ? r.code === "NEED_APPROVAL"
        ? "confirm_on_desktop"
        : "none"
      : r.code === "REVISION_CONFLICT"
        ? "project_get"
        : "check_error",
    error_code: r.ok ? null : r.code || "ERROR",
  };
}
async function call(name, args) {
  return receipt(await rawCall(name, args));
}
async function rawCall(name, args) {
  if (name === "prepare_generation") name = "plan_prepare";
  if (["schema", "version", "get_capabilities"].includes(name))
    return { ok: true, code: "OK", data: { version: "1.8.2", tools } };
  if (!Object.hasOwn(definitions, name))
    return {
      ...error("未知命令，请运行 aistudio schema"),
      code: "UNKNOWN_COMMAND",
    };
  let c;
  try {
    c = JSON.parse(
      fs.readFileSync(path.join(__dirname, "session.json"), "utf8"),
    );
  } catch {
    return error("请在工作台开启 AI 连接");
  }
  return new Promise((resolve) => {
    const s = net.connect(c.pipe);
    let str = "";
    let settled = false;
    const deadline = setTimeout(
      () =>
        finish({ ...error("响应超时，重试前先读取项目状态"), code: "TIMEOUT" }),
      25000,
    );
    const finish = (x) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      s.destroy();
      resolve(x);
    };
    s.once("close", () =>
      finish({
        ...error("连接中断，先读取最新状态再重试"),
        code: "DISCONNECTED",
      }),
    );
    s.on("error", () => finish(error("请启动AI Creative Studio工作台并检查 AI 连接")))
      .on("connect", () =>
        s.write(
          JSON.stringify({
            token: c.token,
            name,
            args,
            request_id: crypto.randomUUID(),
          }) + "\n",
        ),
      )
      .setEncoding("utf8")
      .on("data", (b) => {
        str += b;
        if (str.includes("\n")) {
          try {
            finish(JSON.parse(str));
          } catch {
            finish({
              ...error("响应无效，先查询项目状态"),
              code: "BAD_RESPONSE",
            });
          }
        }
      });
  });
}
async function rpc(q) {
  if (q.id == null) return;
  let result;
  if (q.method === "initialize")
    result = {
      protocolVersion: [
        "2024-11-05",
        "2025-03-26",
        "2025-06-18",
        "2025-11-25",
      ].includes(q.params?.protocolVersion)
        ? q.params.protocolVersion
        : "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "aistudio", version: "1.8.2" },
    };
  else if (q.method === "tools/list") result = { tools };
  else if (q.method === "tools/call") {
    const r = await call(q.params.name, q.params.arguments || {});
    result = {
      structuredContent: r,
      content:
        r.ok && ["asset_preview", "library_preview"].includes(q.params.name)
          ? [{ type: "image", mimeType: "image/jpeg", data: r.data.jpeg }]
          : [{ type: "text", text: JSON.stringify(r) }],
      isError: !r.ok,
    };
  } else if (q.method === "ping") result = {};
  console.log(
    JSON.stringify({
      id: q.id,
      jsonrpc: "2.0",
      ...(result
        ? { result }
        : { error: { code: -32601, message: "Method not found" } }),
    }),
  );
}
async function start() {
  const a = process.argv.slice(2);
  if (a[0] === "mcp") {
    for await (const line of require("readline").createInterface({
      input: process.stdin,
    })) {
      try {
        await rpc(JSON.parse(line));
      } catch {
        console.log(
          JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: "Invalid request" },
          }),
        );
      }
    }
    return;
  }
  const keys = [],
    args = {};
  while (a.length) {
    let k = a.shift();
    if (k === "--json") continue;
    if (k === "--file")
      Object.assign(
        args,
        JSON.parse(fs.readFileSync(a.shift(), "utf8").replace(/^\uFEFF/, "")),
      );
    else if (k === "--input") Object.assign(args, JSON.parse(a.shift()));
    else if (k.startsWith("--")) {
      k = k.slice(2).replaceAll("-", "_");
      args[
        ["project", "asset", "shot", "task", "operation"].includes(k)
          ? k + "_id"
          : k
      ] = a.shift();
    } else keys.push(k);
  }
  const k = keys.join("_"),
    name =
      {
        project_show: "project_get",
        shot_show: "shot_get",
        asset_bind: "bind_asset",
        task_submit: "submit_generation",
        task_download: "download_result",
        prepare_generation: "plan_prepare",
      }[k] ||
      k ||
      "schema";
  for (const k of [
    "force",
    "permanent",
    "bind_next",
    "time",
    "max_cost",
    "shot_ids",
    "ops",
    "refs",
    "params",
  ])
    if (typeof args[k] === "string" && args[k] !== "tail")
      args[k] = JSON.parse(args[k]);
  const r = await call(name, args);
  console.log(JSON.stringify(r));
  if (!r.ok) process.exitCode = 1;
}
start().catch(() => {
  console.log(JSON.stringify(receipt(error("命令参数错误"))));
  process.exitCode = 1;
});
