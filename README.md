# AI Creative Studio 源码 · 1.5.3

## 开发环境

在 Windows x64 安装 Node.js 22 或 24，解压后进入含 package.json 的目录。在 PowerShell 中运行以下命令。

    npm install
    .\node_modules\.bin\electron.cmd . --user-data-dir="$PWD\dev-profile"

使用独立数据目录可以保护日常使用的项目。运行 npm run build 创建中文 NSIS 安装程序。生成目录为 release153。只打包 app 目录和 package.json。正式发布可另配自己的签名证书。

## 接口配置

默认接口地址 `https://api.example.com/v1` 仅为占位示例。首次使用请在「API 设置」中填写自己的 OpenAI 兼容接口地址和密钥。

## 代码结构

- app/main.js 负责窗口、本地数据库、生成确认、任务恢复和按素材上传。app/preload.js 限制界面调用范围。
- app/services.js 按站点独立管理 HTTPS 服务地址、授权的模型列表、默认站点及本机加密凭据。首次升级迁移旧配置。app/api.js 处理图片及视频的请求格式。扩充协议时需要同时处理请求参数、返回值、进度及下载。
- app/hosts.js 负责备用站点、直链提取和回读校验。app/cos.js 负责私有对象和签名链接。模型站点切换和直链备用策略相互独立。
- app/references.js 处理素材引用和排序。app/catalog.js 构建素材与商品索引并校验变量。app/vault.js 进行原件复用、缩略图缓存、清单校验与恢复。
- app/ui.js 和 app/studio.js 负责对话、画布、设置页、商品、素材库和备份交互。样式分别位于 app/ui.css 及 app/studio.css。

## 离线验证

先运行纯本机逻辑测试。

    node --test test-references.cjs test-platform.cjs

Electron 测试使用临时用户目录和模拟请求。请分别设置 QA_FIXTURE 和 QA_CLIP 为一张正方形 JPG 及一个可播放的 MP4 的绝对路径，然后在 PowerShell 执行下列命令。上一级 v153 目录会留下测试用素材副本及日志，请选用非敏感素材。

    .\node_modules\.bin\electron.cmd qa153.cjs --disable-gpu --disable-backgrounding-occluded-windows

打包后使用 Python 3 和 Playwright 验证桌面程序。若有 1.5.2 版，请把其解包目录放在 release152/win-unpacked 下再执行最后一条命令。

    python -m pip install playwright
    python smoke153.py
    python smoke153.py --upgrade

使用方式、升级与迁移范围见同目录《更新说明-1.5.3.md》。


