---
name: aistudio-canvas
description: 在AI Creative Studio工作台 1.7 通过授权 CLI 或 MCP 管理项目素材、分镜、生成预算、版本采纳、废片清理和导出。
---
先用 doctor 和 project_list 确认已连接、项目已授权。运行 aistudio.cmd schema 查看本机参数。命令名与 MCP 工具名相同，复杂输入用 aistudio.cmd shot_update --file request.json。写操作传 project_id 和最近一次 project_get 返回的 revision。发生 REVISION_CONFLICT 时重新读取并合并用户编辑。

- [拆资产与分类](references/01-asset-library.md)
- [布局与连线](references/02-canvas-layout.md)
- [审稿与预算](references/03-video-prompt-qc.md)
- [重抽和导出](references/04-regenerate-cleanup-export.md)

按 status、asset_id、next_action、error_code 判断结果，详细信息见 data。NEED_APPROVAL 表示等待本机确认。不要代点支付、修改凭据或绕过上传策略。待核对或超时先查 task_list，避免重复付费。

仅在用户要求清理的项目内删除。asset_delete 默认回收，permanent 为布尔真时永久删除。零引用及未采纳废片允许直接清理。shot_delete、node_delete、asset_delete 遇到 PROTECTED 先列受影响镜头，只有明确获准时才传 force。跨项目、商品档案和在用文件交给本机核对。## 批量编辑策略（1.8）

优先用 project_summary 读取项目 revision、资产 reference_count 与 locked、分镜状态及 cost，再用 shot_create_full 一步建镜。多步编辑用 batch_ops，在外层传 project_id、revision 和 ops，每项为 {"name":"工具名","args":{}}。例如

    {"ops":[{"name":"shot_create_full","args":{"shot_id":"S1","raw_prompt":"@商品 缓慢推近","refs":[{"asset_id":"A","version_id":"v1","order":1,"role":"reference_image","alias":"商品"}],"params":{"model":"seedance-2.6-flash","resolution":"480p","seconds":5},"x":400,"y":80}},{"name":"node_move","args":{"shot_id":"S1","x":520,"y":140}}]}

每批 1–100 步，允许 shot_create_full、shot_update、bind_asset、shot_clone、shot_batch_update、node_move、node_connect、node_disconnect 和 canvas_layout。失败检查步骤编号，修正后再提交。付费、删除、审核和文件操作沿用原工具。超时或断连后先读 project_summary 核对结果，避免重复建镜。
