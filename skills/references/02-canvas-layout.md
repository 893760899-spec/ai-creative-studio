# 画布
shot_import 用唯一 shot_id 和 raw_prompt，口播另填 voiceover。先排分镜顺序，再用 node_connect 指定 from、to 的节点 ID。node_disconnect 断线，node_move 传 node_id 或旧接口要求的标识及 x、y。串联镜头按依赖从左向右，独立方案另起泳道。canvas_layout 后读取 project_get 核对边和输入。

六张以上参考图可折叠。单击展开，拖动超过 5 像素存储独立坐标。不要重置手动坐标。Shift 框选后拖动，Ctrl+F 搜索。shot_clone 复制输入关系，保留原镜头成片。shot_batch_update 传 shot_ids 数组和 params，只改视频模型、清晰度、秒数、比例。