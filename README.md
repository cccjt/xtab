# xTab 新标签页

Chromium 系（Chrome / Edge / Opera / Brave / Vivaldi / Yandex / 360 / QQ / 搜狗）与 Firefox 115+ 的 Manifest V3 新标签页扩展，也可作为网页版使用。支持自定义桌面、分组图标、Markdown 备忘录、33 个内置组件、自定义脚本和账号云同步；服务端接口可自行实现。

官网：https://www.ycwlsoft.com/products/xtab 。第三方资源来源见 [public/NOTICE.txt](public/NOTICE.txt)。

## 安装与开发

- 扩展：开启浏览器开发者模式，直接“加载已解压的扩展程序”选择 `dist/`，或解压 `artifacts/browser/xtab-<版本>-chromium-mv3.zip` 后选择含 `manifest.json` 的目录；Firefox 115+ 在 `about:debugging` → “此 Firefox” → “临时载入附加组件”载入 `-firefox-mv3.zip`。浏览器询问是否保留新标签页变更时选择保留。
- 两份包均为未签名 MV3：Chromium 包沿用原 manifest；Firefox 包补扩展 ID，并用后台页面加载 ES 模块。Firefox 上架还需处理沙箱 CSP 中的 `'unsafe-eval'`；Chrome 商店当前暂不上架。
- 网页版支持本地数据与自有账号登录；浏览器书签功能需安装扩展。
- 环境：Node.js 22.12+、pnpm 11.10.0。

```powershell
pnpm install --frozen-lockfile
pnpm dev            # http://127.0.0.1:5173/newtab.html
pnpm test
pnpm build          # dist/ + artifacts/browser/ 两份扩展包
pnpm typecheck
pnpm lint
pnpm format:check
```

`pnpm build` 同时产出网页 `dist` 与 `xtab-<版本>-{chromium,firefox}-mv3.zip`；已有 `dist` 可用 `pnpm package:browsers` 单独重打包（仅用 Node 内置模块，不改写 `dist/manifest.json`）。改代码后重新构建，并在扩展管理页重新加载。

## 桌面与组件

- 原版壁纸、字体、六个分组、搜索、时钟、混合尺寸网格、文件夹、右键菜单与拖拽均保留；单图标可调整宽/高跨度，主题外观在“桌面外观”设置首位。
- 33 个固定原生组件覆盖参考站 26 类与 7 个独有组件；卡片详情与右键编辑走组件自身设置。旧桌面自动迁移分组、网站、便签和待办并保留原数据；无法等价转换的旧脚本保留实例。
- 自定义脚本支持 `root`、`GM_addStyle(css)`、`GM_getValue` / `GM_setValue` / `GM_deleteValue`、`GM_fetch(url, options)`、`GM_cloudStorage` 和 `GM_openURL(url)`；源码最多 50,000 字符，本地存储 1 MiB，登录用户的云端存储按“账号 + 组件”隔离、单组件 50 MiB（整份桌面快照 4 MiB）。脚本运行在 Manifest sandbox 的独立 iframe，无同源权限、禁直接 fetch/XHR；网络与云端数据分别经自有代理和云存储接口访问。
- 组件开发文档（可直接提供给 AI）：https://www.ycwlsoft.com/products/xtab-widget-doc，覆盖全部 GM API、参数、存储额度与复杂组件示例。
- 自定义脚本文档优化稿：[开发文档（待确认）](docs/custom-script-development.md)，规定名称与说明统一写在必填头部，取消脚本的独立名称输入，并包含拟新增的沙箱内置 Vue 3（`setup() + template`）和在线库加载方法 `GM_loadLibrary(url)`。确认后再实现并同步编辑器与官网，当前运行行为保持不变。
- 天气：本地缓存与后端缓存均为 2 小时；卡片挂载且非预览时按剩余时间自动刷新，失败 10 分钟后重试，卸载后不再建定时器；详情页 2 小时内点刷新只提示“数据已是最新”，不重复请求；切城、自动定位与显式刷新仍即时取数。
- 壁纸已接入必应每日图和 Wallhaven 公开 SFW 榜单；登录后自定义壁纸上传与收藏走自有后端并跨设备同步，访客仅存本机，纯色壁纸本地生成。官方壁纸与 Deepin 无可用数据源，动态壁纸入口保留并标注“暂未接入”。
- 搜索引擎可自定义，添加弹窗会列出已添加项并对缺失图标提供本地回退；网页版右上角显示官网、源码仓库及 Chrome / Firefox / Edge 下载入口。
- 设置本机优先，登录后按云端情况同步；桌面快照上限 4 MiB，原生组件单实例 1 MiB，令牌、密码、验证码不进快照。细节见 [本地设置与云同步](docs/local-settings.md)。

天气、汇率、词典、名画和热搜需要对应后端接口，未提供时显示不可用；电影、AI、订阅支付等未提供完整在线服务。所有自有业务接口统一经宿主访问 `https://api.ycwlsoft.com/app/*`，禁止绝对 URL、路径穿越和重定向；壁纸列表在扩展中允许直连固定的必应与 Wallhaven 公开源，网页版仍走自有代理。原版股票直连、搜索联想、测速、JSONP、OSS、版本检查、访客签名和订阅支付传输已移除。完整地址见 [外部地址清单](docs/external-requests.md)。

## 初始化与后端接口

- 本机缓存为空时先显示只有时间和搜索框的骨架桌面，再读取公开 `GET /xtab/config`（默认桌面、33 个组件目录、壁纸快照）并缓存，失败时可点击重试，不覆盖已初始化桌面；恢复默认与重置图标也取缓存中的服务端配置。管理员登录 xTab 保存的桌面会剔除便签、待办、天气城市等个人内容及本机壁纸地址，成为所有新用户的默认值。服务端配置在 `ycwlsoft-java` 的 `xtab/src/main/resources/xtab/`，运行期挂载目录优先。
- 所有自有请求带 `X-XTab-Client`（`web`、`ext-chrome`、`ext-edge`、`ext-firefox` 等），仅用于展示与兼容判断，不参与鉴权。
- 组件统一更新检查默认 6 小时错峰、离线退避并校验签名清单；生产公钥未配置时检查器禁用，详见 [组件更新交付](docs/component-update-delivery.md)。

| 能力 | 接口 |
| --- | --- |
| 初始化配置 | `GET /xtab/config`（公开，首次读取一次） |
| 注册 / 登录 / 退出 | `POST /app/auth/initialize`、`/app/auth/sms/send`、`/app/auth/sms/login`、`/xtab/auth/password-login`、`/app/auth/logout` |
| 桌面云同步 | `GET /xtab/desktop`、`POST /xtab/desktop` |
| 内置组件数据 | 按需实现 `/xtab/widgets/*` |
| 壁纸库 | 公开源代理、自定义上传、收藏与图片接口 |
| 服务器监控 | `GET /app/server/nodes`（需登录） |

服务端可用任意语言实现，只需遵守 [后端接口约定](docs/backend-api.md)；本地桌面和文件备份不依赖服务端。

## 发布与源码

- 网页版固定为 `https://xtab.ycwlsoft.com/`，由私有仓库 `cccjt/deploy` 的 `xtab-web.yml` 手动触发构建发布；公开仓库不含部署 workflow，服务器地址与凭据只在私有仓库维护。同一流水线上传两份扩展包，配置 `DEPLOY_PAT` 时挂到 GitHub `latest-build` Release。
- 静态隐私说明发布为 `/privacy.html`；商店资料见 [Chrome 上架资料](docs/chrome-web-store.md)，实测结果与未覆盖项见 [验证记录](docs/verification.md)，组件目录见 [原生组件记录](docs/panda-widgets.md)。
- `src/` 为宿主与业务逻辑；`native/` 是手写适配层，改原生组件请改 `native/` 或 `tools/prepare-itab.mjs`，不要直接编辑生成的 `public/itab/`；`public/` 为清单、图标与交付资源；`tests/` 为回归测试；`tools/` 为生成工具。参考前端重新生成（先停开发预览）：`python tools/extract-itab.py` → `node tools/prepare-itab.mjs` → `pnpm build`。
