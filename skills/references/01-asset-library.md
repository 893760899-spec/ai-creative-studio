# 项目资产
按剧本列出角色、场景、商品、道具、音色和承接视频。每项记录出场镜头、主图、不可变细节和缺口。先用 asset_list 和 asset_preview 核验已授权原件。相同商品锁定同一 asset_id 与 version_id，修改外观另建版本。

在 shot_import 的 shots 条目或 shot_update 中指定图片分镜。将下列字段与项目编号和修订号合并。
    {"shot_id":"R1","params":{"type":"image","model":"gpt-image-2.6"},"category":"角色三视图","role_name":"小林","view_role":"正面","alias":"小林正面","raw_prompt":"正面半身，灰色夹克，浅灰背景"}
category 可选角色三视图、场景、道具、商品，后两者归 prop。view_role 可填正面、侧面、背面或三视图。plan_prepare 也可传分类。确认生成后查看 asset_list 中的待审核记录。核对服装、商标与包装后调用 asset_approve。绑定 refs 时明确 asset_id、version_id、order、role、alias。别名不含 @，正文写 @小林正面。