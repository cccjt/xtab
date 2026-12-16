# xTab 新标签页

Chromium 系（Chrome / Edge / Opera / Brave / Vivaldi / Yandex / 360 / QQ / 搜狗）和 Firefox 115+ 的新标签页扩展，Manifest V3。可以装扩展，也可以直接用网页版。

- 网页版：https://xtab.ycwlsoft.com/
- 产品页：https://xtab.ycwlsoft.com/site/
- 使用指南：https://xtab.ycwlsoft.com/site/guide.html

![xTab 当前桌面预览](site/assets/images/xtab-cover.webp)

[更多真实界面截图](https://xtab.ycwlsoft.com/site/#screenshots) · [本地使用说明](docs/user-guide.md)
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

- 桌面：壁纸、字体、可自定义分组、搜索、时钟、混合尺寸网格、文件夹、右键菜单和拖拽都有。单个图标能调宽高跨度，外观设置在“桌面外观”里。旧桌面会自动迁移分组、网站、便签和待办，转换不了的旧脚本保留实例。
- 组件商城统一提供官方与社区组件。时钟、搜索、天气、备忘录等组件通过自己的设置管理内容，支持卡片、详情和独立页面。
- 自定义脚本：跑在独立的沙箱 iframe 里，用 `root` 画卡片，用 GM API 读写数据、发请求、打开网页。声明 `@match` 的插件同时成为网页插件，安装后在匹配页面上运行；这类插件标记为“仅扩展可用”，网页版只能查看，不能添加或打开。支持上传 zip 插件包，包内资源按相对路径离线使用；组件可设为开源（可看源码、下载 zip）或闭源（只能使用）。开发文档见 https://xtab.ycwlsoft.com/site/widget-doc.html ，也可以看 [docs/custom-script-development.md](docs/custom-script-development.md)。
- 壁纸：接了必应每日图和 Wallhaven 公开榜单。登录后能上传 JPG/PNG/WebP/GIF/AVIF 图片或 MP4 视频、收藏并跨设备同步，访客只存本机。
- 当前云端壁纸会在首屏后下载到浏览器本地 IndexedDB，仅保留一份（视频包含封面）；更换成功后原子覆盖，失败保留旧缓存。重开优先读取匹配的本地文件，官方签名过期也无需重新下载；未缓存且服务端拒绝访问时仍显示内置小壁纸。缓存对象地址不会写入云端桌面配置。
- 账号：设置先存本机，登录后按云端情况同步。不另设桌面快照与组件数据固定额度，实际受浏览器和服务端资源限制；令牌、密码、验证码不写进快照。

联网组件需要对应的数据源或后端，不能保证离线取得实时数据。AI 桥接与组件本地调试已提供，需在设置中主动开启和配对。自有接口经宿主请求 `https://api.ycwlsoft.com/xtab/*` 或 `/app/*`，不允许绝对 URL、路径穿越和重定向。完整地址见 [docs/external-requests.md](docs/external-requests.md)。

## 后端接口

本机缓存为空时，先显示只有时间和搜索框的骨架桌面，再取公开的 `GET /xtab/config`（默认桌面、组件目录、壁纸快照）并缓存。取不到可以点重试，不会覆盖已经初始化好的桌面。“恢复默认”和“重置图标”也读这份缓存。

自有请求都带 `X-XTab-Client`（`web`、`ext-chrome`、`ext-edge`、`ext-firefox` 等），只用来判断来源，不参与鉴权。

| 能力 | 接口 |
| --- | --- |
| 初始化配置 | `GET /xtab/config` |
| 注册 / 登录 / 退出 | `POST /app/auth/initialize`、`/app/auth/sms/send`、`/app/auth/sms/login`、`/xtab/auth/password-login`、`/app/auth/logout` |
| 桌面云同步 | `GET /xtab/desktop`、`POST /xtab/desktop` |
| 内置组件数据 | 按需实现 `/xtab/widgets/*` |
| 壁纸库 | 公开源代理、上传、收藏和图片接口 |
| 服务器监控 | `GET /app/server/nodes`（需登录） |

后端用什么语言都行，按 [docs/backend-api.md](docs/backend-api.md) 实现即可。本地桌面和文件备份不依赖后端。

## 文档

- [使用指南](docs/user-guide.md)
- [界面截图说明](docs/site-screenshots.md)
- [组件开发文档](https://xtab.ycwlsoft.com/site/widget-doc.html)（可以直接给 AI 用）
- [脚本组件开发](docs/custom-script-development.md)
- [本地设置与云同步](docs/local-settings.md)
- [后端接口约定](docs/backend-api.md)
- [扩展更新检查](docs/extension-update.md)
- [外部地址清单](docs/external-requests.md)
- [组件更新交付](docs/component-update-delivery.md)
- [验证记录](docs/verification.md) / [原生组件记录](docs/panda-widgets.md) / [Chrome 上架资料](docs/chrome-web-store.md)
- 隐私说明：https://xtab.ycwlsoft.com/privacy.html
