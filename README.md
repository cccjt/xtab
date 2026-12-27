# xTab 新标签页

Chromium 系（Chrome / Edge / Opera / Brave / Vivaldi / Yandex / 360 / QQ / 搜狗）和 Firefox 115+ 的新标签页扩展，Manifest V3。可以装扩展，也可以直接用网页版。

- 网页版：https://xtab.ycwlsoft.com/
- 产品页：https://xtab.ycwlsoft.com/site/
- 使用指南：https://xtab.ycwlsoft.com/site/guide.html

![xTab 当前桌面预览](site/assets/images/xtab-cover.webp)

[更多真实界面截图](https://xtab.ycwlsoft.com/site/#screenshots) · [使用指南](site/guide.html)
- 第三方资源：见 [public/NOTICE.txt](public/NOTICE.txt)

## 安装

- 开发版：`pnpm build` 后打开扩展管理页，开启开发者模式，用“加载已解压的扩展程序”选 `dist/`。
- 分发包：解压 `artifacts/browser/` 里的 zip。Chromium 系选解压后含 `manifest.json` 的目录；Firefox 115+ 在 `about:debugging` → “此 Firefox” → “临时载入附加组件”里选 zip 或 `manifest.json`。浏览器问是否保留新标签页时选保留。
- 两份包都没签名。Firefox 包补了扩展 ID，用后台页面加载 ES 模块；要上架 Firefox 还得处理沙箱 CSP 里的 `'unsafe-eval'`。Chrome 商店暂时不上架。
- 网页版数据存在浏览器本地，登录走自有账号；书签相关功能要装扩展。

## 开发

Node.js 22.12+，pnpm 11.10.0。

`newtab.html` 现在直接启动自有桌面，不再需要 `?desktop=own`。旧参数链接仍可打开同一桌面；参考版只保留在 `tests/fixtures/desktop-fidelity.html?reference` 对照页中。当前使用自有桌面和独立组件沙箱；官网截图与使用指南以当前运行界面为准。

```powershell
pnpm install --frozen-lockfile
pnpm dev            # http://127.0.0.1:5173/newtab.html
pnpm test
pnpm build          # 网页 dist/ 和两份扩展包
pnpm typecheck
pnpm lint
pnpm format:check
```

`pnpm build` 会同时生成 `dist/` 和 `artifacts/browser/xtab-<版本>-{chromium,firefox}-mv3.zip`。`dist` 已存在时可以只跑 `pnpm package:browsers` 重打包，它只用 Node 内置模块，不会改 `dist/manifest.json`。改完代码记得重新加载扩展。

## 功能

- 桌面：壁纸、字体、可自定义分组、搜索、时钟、混合尺寸网格、文件夹、右键菜单和拖拽都有。单个图标能调宽高跨度，外观设置在“桌面外观”里。旧桌面会自动迁移分组、网站、便签和待办，转换不了的旧脚本保留实例。扩展版支持在浏览器标签栏右键网站标签，通过「添加到」把当前网址直接加入指定分组（Chrome 149+；使用基础网站图标，获取失败时显示文字图标）。
- 组件商城统一提供官方与社区组件。时钟、搜索、天气、备忘录等组件通过自己的设置管理内容，支持卡片、详情和独立页面。
- 已添加的组件会自动准备本地代码和资源，默认桌面、导入及账号同步得到的组件采用相同流程；已有资源直接复用，缺失时自动补齐，失败可在桌面提示中重试。准备完成后按组件自身的点击、展示或网页匹配条件运行；例如 B 站平铺仍由组件入口打开才生效。用户停用和站点停用设置会保留。
- 自定义脚本：跑在独立的沙箱 iframe 里，用 `root` 画卡片，用 GM API 读写数据、发请求、打开网页。声明 `@match` 的插件同时成为网页插件，安装后在匹配页面上运行；这类插件标记为“仅扩展可用”，网页版只能查看，不能添加或打开。支持上传 zip 插件包，包内资源按相对路径离线使用；组件可设为开源（可看源码、下载 zip）或闭源（只能使用），新建组件默认闭源、仅用户明确要求时开源（AI 创建同样默认闭源）。开发文档见 [组件开发文档](site/widget-doc.html)，配置和数据约束见 [AGENTS.md](AGENTS.md)。
- 壁纸：接了必应每日图和 Wallhaven 公开榜单；“官方壁纸”下方的“抖音壁纸”菜单提供实时来源，按分类、静态/动态、最新/最热浏览并预览应用，图集按单张图片展示并保留作者与原作品入口。壁纸库「参数设置」提供自动轮换开关，轮换图库由后端决定，当前固定为官方壁纸，旧本地分类不再参与选择。抖音来源和自动轮换需要配套新版后端；第三方地址失效且本地无缓存时，需重新从列表选择。登录后能上传 JPG/PNG/WebP/GIF/AVIF 图片或 MP4 视频、收藏并跨设备同步，访客只存本机。
- 当前云端壁纸会在首屏后下载到浏览器本地 IndexedDB，仅保留一份（视频包含封面）；更换成功后原子覆盖，失败保留旧缓存。重开优先读取匹配的本地文件，官方签名过期也无需重新下载；未缓存且服务端拒绝访问时仍显示内置小壁纸。缓存对象地址不会写入云端桌面配置。
- 账号：设置先存本机，登录后按云端情况同步。不另设桌面快照与组件数据固定额度，实际受浏览器和服务端资源限制；令牌、密码、验证码不写进快照。

联网组件需要对应的数据源或后端，不能保证离线取得实时数据。AI 桥接与组件本地调试已提供，需在设置中主动开启和配对。自有接口经宿主请求 `https://api.ycwlsoft.com/xtab/*` 或 `/app/*`，不允许绝对 URL、路径穿越和重定向。接口实现以当前请求代码和后端 Controller 为准。

## 后端接口

首次离线初始化使用内置完整默认桌面，已有本机桌面优先显示；`GET /xtab/config` 提供默认配置、组件清单、共享城市及登录账号配置。迟到响应不覆盖用户编辑，配置协议校验失败不会反复下载。默认桌面由后端默认文件同源生成。

自有请求都带 `X-XTab-Client`（`web`、`ext-chrome`、`ext-edge`、`ext-firefox` 等），只用来判断来源，不参与鉴权。

| 能力 | 接口 |
| --- | --- |
| 初始化配置 | `GET /xtab/config` |
| 注册 / 登录 / 退出 | `POST /app/auth/initialize`、`/xtab/auth/email/send`、`/xtab/auth/email/login`、`/xtab/auth/email/register`、`/xtab/auth/password-login`、`/app/auth/logout` |
| 桌面配置上传 | `POST /xtab/sync` |
| 备忘录正文 | 独立 `GET /xtab/notes`、`POST /xtab/notes` |
| 内置组件数据 | 按需实现 `/xtab/widgets/*` |
| 壁纸库 | 公开源代理、上传、收藏和图片接口 |
| 服务器监控 | `GET /app/server/nodes`（需登录） |

接口以 `ycwlsoft-java` 对应 Controller 为准；修改协议时同步核对宿主调用与回归测试。本地桌面和文件备份不依赖后端。

## 文档与维护

- [使用指南](site/guide.html) · [组件开发文档](site/widget-doc.html)
- [仓库规范与组件配置契约](AGENTS.md)
- [隐私说明](https://xtab.ycwlsoft.com/privacy.html)

媒体审计：先运行 `node tools/audit-media.mjs`，再运行 `python tools/audit-extension-size.py`（需要已有 Chromium 安装包）；外部地址盘点使用 `node tools/audit-external-urls.mjs`。生成结果位于 `artifacts/audits/`，不参与发布范围选择。媒体发布工具使用固定的 `tools/media-release-assets.json`，调整清单前核对动态资源与用户配置引用。
# 静态卡片本地试验

新标签页优先显示已有 HTML 缓存，随后确认配置并按需更新；同样的展示内容保留原节点。未声明休眠的安全展示卡片也可保存首屏封面，原脚本继续运行；含输入或私密内容的界面不保存。没有缓存时显示组件名称与加载状态。

脚本卡片启动使用共享并发队列。组件可通过 `GM_staticCard.entry` 声明轻量入口，或通过 `GM_staticCard.ready` 在展示就绪后申请静态 HTML 化；成功后卡片沙箱释放，详情按点击独立启动，定时业务更新继续使用原 `GM_poll` 缓存期限。未适配及含输入、媒体或持续任务的组件保持运行。完整契约与示例见 [组件开发文档](site/widget-doc.html)。

这是宿主能力变更，已安装云组件须完成源码适配才会休眠；仅更新宿主不会自动改变它们的声明或发布商城新版本。显示缓存仍占用 DOM/图片内存，不能理解为零内存。
