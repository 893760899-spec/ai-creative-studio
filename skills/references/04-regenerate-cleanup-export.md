# 版本与后期
查看 task_status、task_list，下载中断用 download_result。卡住时 task_cancel 只停止本地流程，核对上游费用。task_retry_failed 按当前草稿重试明确失败镜头，传 max_cost 并等待本机确认。
对比人物、商品、声音和末帧。仅清晰度不足时从版本面板选择原版换分辨率重抽。1、2、3 切换右侧版本。shot_adopt 指定 shot_id 和 task_id，换版后用 shot_recheck 核对下游。
frame_extract 传 task_id、time 和 bind_next。time 用 tail 或非负秒数。检查衔接帧并审核，再在下一镜写对应别名。
确认最终版本和引用后才调用 cleanup_unadopted。它保留定稿和仍有引用的历史视频。桌面导出采用版生成编号文件和两种清单。project_export_roughcut 按泳道拼接定稿视频，要求编码、分辨率、时基和音轨一致。项目 ZIP 迁移后复核剧本、镜头、参考和定稿，重新授权 AI 与上传策略。