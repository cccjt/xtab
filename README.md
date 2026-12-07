# xTab 新标签页

Chromium 系（Chrome / Edge / Opera / Brave / Vivaldi / Yandex / 360 / QQ / 搜狗）与 Firefox 的 Manifest V3 新标签页扩展，支持自定义桌面、网址分组、实用组件和 Markdown 备忘录。账号与云同步通过 HTTP 接口接入，服务端可自行实现。第三方资源来源与适配说明见 [NOTICE.md](NOTICE.md)。

官网：https://www.ycwlsoft.com/products/xtab

## 安装与运行

1. 在 Chrome 的 `chrome://extensions`、Edge 的 `edge://extensions`（Opera / Brave / Vivaldi / Yandex / 360 / QQ / 搜狗 的扩展管理页同理）开启开发者模式。
2. 使用 `artifacts/browser/xtab-<版本>-chromium-mv3.zip`：解压后选择“加载已解压的扩展程序”，指向包含 `manifest.json` 的目录；也可以直接选本项目的 **dist** 目录。
3. Firefox 115+ 打开 `about:debugging` → “此 Firefox” → “临时载入附加组件”，选择 `artifacts/browser/xtab-<版本>-firefox-mv3.zip`（或解压后的 `manifest.json`）。
4. 新开标签页即可使用；浏览器询问是否保留新标签页变更时选择保留。

两份包都是未签名的 Manifest V3 扩展。Chromium 包沿用原 manifest；Firefox 包补了扩展 ID，并用后台页面加载 ES 模块脚本。Firefox 商店审核还需处理沙箱 CSP 中的 `'unsafe-eval'`，当前按未签名包分发；Chrome 商店状态以开发者控制台为准。

开发环境：Node.js 22.12+、pnpm 11.10.0。

```powershell
pnpm install --frozen-lockfile
pnpm test
pnpm build
pnpm dev
```

网页预览地址为 `http://127.0.0.1:5173/newtab.html`。网页和扩展均支持短信注册 / 登录及密码登录；浏览器书签功能需安装扩展。修改代码后重新 build，再在扩展管理页点击重新加载。

## 初始化配置

客户端不内置默认桌面、组件目录和壁纸快照。首次启动（本机缓存为空）时先显示只有时间和搜索框的骨架桌面，再请求公开接口 `GET /app/xtab/config` 取得默认桌面、33 个组件的名称/分类/尺寸/描述与 Wallhaven 榜单快照，成功后写入本机缓存并替换骨架；此后启动直接使用缓存，不再请求，也不会覆盖已初始化的桌面。配置读取失败时保留骨架桌面并显示可点击重试的提示。

恢复默认布局、重置图标与组件库目录都使用缓存中的服务端配置；清空浏览器存储后重新打开会再次拉取。服务端内置配置在 `ycwlsoft-java` 的 `xtab/src/main/resources/xtab/`，运行期由容器挂载目录 `/app/xtab/config` 中的同名文件优先覆盖（宿主 `${REMOTE_PATH}/xtab`）；前端仓库只保留 `src/bootstrap-defaults.json` 这份骨架。

管理员账号（服务端环境账号）可以直接在 xTab 里用“密码登录”登录并调整桌面：保存后，这份桌面即成为所有新用户的默认初始化配置（实时生效，无需发版）。下发时只保留外观与分组，便签、待办、天气城市等个人内容以及本机壁纸地址会被剔除；管理员未配置过桌面时，继续使用内置或挂载目录中的默认文件。

所有自有后端请求都携带 `X-XTab-Client` 请求头，网页版为 `web`，扩展按浏览器区分为 `ext-chrome`、`ext-edge`、`ext-firefox`、`ext-opera`、`ext-brave`、`ext-vivaldi`、`ext-yandex`、`ext-360`、`ext-qq`、`ext-sogou` 或 `ext-other`。识别逻辑在 `src/client-channel.ts`，服务端只作展示与兼容性判断，不参与鉴权；取值清单见 [后端接口约定](docs/backend-api.md)。

`pnpm build` 会同时产出网页 `dist` 与两份扩展包：

```powershell
pnpm build
# artifacts/browser/xtab-1.1.2-chromium-mv3.zip
# artifacts/browser/xtab-1.1.2-firefox-mv3.zip
# 已有 dist 只需重新打包：node tools/build-browser-packages.mjs
```

打包脚本只依赖 Node 内置模块；Firefox 包额外生成 `background.html`，不会改写网页版 `dist/manifest.json`。

## 网页版发布

网页版固定地址为 `https://xtab.ycwlsoft.com/`，由私有部署仓库 `cccjt/deploy` 自动构建发布。公开仓库不包含任何部署 workflow，服务器地址、发布目录与 SSH 凭据只在该私有仓库维护。

- 源仓库推送后，在私有仓库 Actions 手动触发 `xtab-web.yml`（或调用 workflow_dispatch API）；当前没有定时轮询。流水线测试、构建通过后发布，并按源码提交去重。
- 同一流水线还会上传 Chromium / Firefox 扩展包为 Actions artifacts；配置 `DEPLOY_PAT` 时同步挂到 `cccjt/xtab` 的 `latest-build` Release。
- 官网产品介绍页为 `https://www.ycwlsoft.com/products/xtab`（页面源码在 `ycwl-home-nuxt`）。
- Web 版支持本地数据和自有账号登录，浏览器书签需安装扩展。

Chrome 商店填写资料见 [上架资料](docs/chrome-web-store.md)，隐私说明随静态站点发布为 `/privacy.html`。外部数据入口见 [完整外部地址清单](docs/external-requests.md)。

## 原版界面与适配范围

- 原版壁纸、字体、六个分组、搜索、时钟、混合尺寸网格、文件夹、右键菜单、拖拽与设置面板。
- 原版自定义文字 / 图片图标；本地网站目录及便签、待办、日历、时钟、倒计时等组件目录。
- 单图标右键菜单提供宽度、高度滑块，按当前网格可用空间限制最大跨度；细轨道和白心蓝边圆点与设置页一致。组件内容沿用兼容模板，自定义尺寸随桌面保存。
- 自有账号登录、按用户隔离的桌面、完整便签和待办保存、版本冲突提示、JSON 备份及恢复副本。
- 自动迁移上一版桌面的分组、网站、便签和待办，迁移前保留原数据。

天气、汇率、词典、名画和热搜需要对应的后端接口；未提供数据时显示不可用。电影、AI、订阅支付等未提供完整在线服务。壁纸库已接入必应每日图和 Wallhaven 公开 SFW 榜单；官方壁纸与 Deepin 没有可用数据源，已从分类中移除；动态壁纸入口保留并标注“暂未接入”。组件目录包含本地可用项目，具体接口范围见下文。

自定义壁纸登录后上传到自有后端并按账号跨设备同步，访客仅保存在本机；纯色壁纸完全本地生成。壁纸收藏需要登录，收藏原图由后端下载并存储，“我的收藏”列表会在本机缓存最近一次 JSON 结果。本机只保留一份桌面配置：登录后按云端情况上传本机编辑或使用云端配置，退出登录后清空并恢复默认桌面。令牌、密码、验证码、账号资料不进入快照。

设置优先保存在本机，账号面板显示当前分区及最近保存时间；重新打开账号桌面和恢复网络后重试云同步。存储分区、跨标签页保护、同步元数据及文件范围见 [本地设置与云同步](docs/local-settings.md)。

原版运行时在单独 iframe 文档中加载；其 localStorage 与便签表是每个页面独立的工作副本，只有通过父页和后台版本检查才能落盘。该同源 iframe 用于运行环境分隔，并非安全沙箱。

除壁纸列表外，所有业务接口统一经宿主 `src/auth.ts` 访问 `https://api.ycwlsoft.com/app/*`，禁止绝对 URL、路径穿越及 HTTP 重定向。壁纸列表在安装扩展时允许直连 `www.bing.com` 的固定每日图接口和 `wallhaven.cc/api/v1` 公开榜单，网页版没有跨域权限，仍走自有后端代理；收藏、上传和自定义列表始终经宿主。新增在线能力应先定义明确的 HTTP 接口协议，再由宿主接入；不要转发原版路径，也不要加入任意 URL 代理。

原版股票直连、搜索联想、测速、JSONP、OSS 上传/取色/缩放、版本检查、访客签名、订阅支付传输实现已移除；原 axios 替换为明确报错的兼容入口。内容适配器提供本地目录，并通过宿主获取已接入的在线数据，iframe 的 fetch/XHR 只允许本地资源，安装包 CSP 再限制接口域名及脚本、图片、字体、媒体等出口。搜索和网站快捷方式仍可正常打开外部网页。

补充的 54 张静态图片随扩展离线交付；未打包的动态图片使用本地占位。两款原在线字体使用本地替代；PDF 的原在线 CMap / 字体资源尚未接入，会明确报错。此清理不会把未接入的在线功能标记为已实现。

参考前端重新生成（通常不需要，生成结果已纳入版本控制）：先停止开发预览，生成完成再启动，避免热更新读取到复制过程中的原始文件。

```powershell
python tools/extract-itab.py
node tools/prepare-itab.mjs
pnpm build
```

`native/` 是手写适配层，`public/itab/` 是参考包及生成后的交付资源；修改适配请修改 `native/` 或 `tools/prepare-itab.mjs`，不要直接编辑生成文件。

## 组件库与自定义脚本

添加弹窗默认显示组件列表，不含左栏；沿用原版磨砂壁纸、半透明双列卡片和小号蓝色按钮，卡片内运行固定组件预览。顶部可以搜索、选择目标分组、放大弹窗或添加自定义组件。

内置目录改为 33 个固定原生模块，覆盖参考站 26 类组件和原有 7 个独有组件。卡片及点击后的详情使用本地组件资源；右键编辑进入组件自身设置，不再编辑内置源码。用户自定义脚本仍保留。具体状态见 [原生组件记录](docs/panda-widgets.md)。

已知未经修改的旧模板自动迁移，保留 ID、位置、尺寸、布局范围和原始数据；用户编辑过的脚本不覆盖。原生状态保存到 `config.nativeStorage`，每实例上限 256 KiB，整份桌面仍受 1 MiB 限制。书签目录、待办、笔记正文等进入快照；书籍文件和笔记附件仍为本机 IndexedDB 数据，不包含在云同步中。

`native/builtin-widget.js` 为 Vue 宿主，`native/builtin-runtime.js` 为固定模块运行入口；`native/panda-vendor` 是本地适配的参考资源，`tools/prepare-native-widgets.mjs` 离线生成 `public/builtin`。原生 iframe 是可信同源模块，不是用户脚本沙箱。原生接口经 `native-widget-service.ts` / `native-monitor-service.ts` 转到配置的后端服务。

以下源码编辑能力仅针对自定义脚本：

- **网址**：填写名称、http/https 地址、图标文字与背景色，生成普通网址图标。
- **布局范围**：网址和脚本均可用四个细滑块设置最小/最大宽度与高度（单位：格），上限取当前页面容量。右键布局遵守保存的范围；编辑范围会同步调整当前尺寸。旧文字图标也可通过“编辑图标”补设范围。
- **脚本**：填写名称与 JavaScript，点击“运行预览”查看效果，再添加到桌面。可插入内置计数器示例。
- 桌面不显示悬浮工具条；右键“编辑图标”可修改源码，并通过“运行脚本”开关暂停或恢复。卡片右键仍可调整比例与删除。预览数据独立，不会改写已有卡片存储。
- 脚本可使用 `root` 渲染 DOM、`GM_addStyle(css)` 添加样式，以及 `GM_getValue(key, fallback)`、`GM_setValue(key, value)`、`GM_deleteValue(key)` 读写本组件 JSON 数据；`GM_info.name` 是名称，`GM_info.data` 是转换前的初始数据副本。
- `GM_getService(name, params)` 仅允许八种白名单服务，经宿主调用自有后端；当前服务器监控已适配 `/app/server/nodes`，其余返回未接入。预览不发真实请求，示例数据明确标注。`GM_openURL(url)` 仅在用户点击或按键后打开 http/https 网页，预览不会打开外部页。
- 源码最多 50,000 字符，每个组件存储最多 16 KiB；不支持凭据字段、原型键和不符合桌面快照规则的数据，错误会在卡片显示，保留原有效存储。整份桌面仍受 1 MiB 快照限制。
- 初始历史数据不占用 16 KiB 修改存储；便签标题、删除和正文修改保存差量，大便签的小改动无需重复全文。大量新增/替换正文仍受修改存储上限限制，原始正文保留在初始数据内。
- 这是桌面卡片脚本能力，不是完整油猴运行环境；不支持其他网页注入、`@match`、`@require`、`GM_xmlhttpRequest` 或扩展 API。脚本不接收账号令牌及父页存储，业务接口仍由宿主接入自有后端。
- 运行页使用无同源权限的独立 iframe 和 Manifest sandbox，CSP 禁止 fetch/XHR、外部资源及嵌套框架。脚本仍是可执行代码，没有 CPU/内存配额；死循环或大量分配可能卡住页面，当前尚未验证真实扩展下的进程隔离。

自定义源码和存储沿用现有桌面快照/备份；原生在线组件使用 `/app/xtab/widgets/*` 接口。沙箱约定参见 [Chrome Manifest sandbox](https://developer.chrome.com/docs/extensions/reference/manifest/sandbox)。

## 后端接口

服务端可使用任意语言、框架和数据库实现，只需遵守 [后端接口约定](docs/backend-api.md)。本地桌面与文件备份不依赖服务端；在线能力按需接入。

| 能力 | 需要实现的接口 |
| --- | --- |
| 初始化配置（默认桌面、组件目录、壁纸快照） | `GET /app/xtab/config`，公开只读，首次启动读取一次 |
| 注册、登录与退出 | `POST /app/auth/initialize`、`/app/auth/sms/send`、`/app/auth/sms/login`、`/app/xtab/auth/password-login`、`/app/auth/logout` |
| 桌面云同步 | `GET /app/xtab/desktop`、`POST /app/xtab/desktop` |
| 天气、汇率、词典、名画、热搜 | 按需实现 `/app/xtab/widgets/*` 对应接口 |
| 壁纸库 | 公开源代理、自定义上传、收藏与图片接口，见后端接口约定 |
| 服务器监控 | `GET /app/server/nodes`，需要登录 |

文档包含请求参数、响应结构、RSA 加密约定、同步版本冲突处理、组件数据格式和更换 API 地址的方法，不要求使用特定服务端工程或表结构。

## 目录与验证

- `src/`：原版宿主、v2 模型、旧格式迁移、后台消息协调、认证和同步。
- `public/`：Manifest、图标、参考前端与本地静态目录。
- `tests/`：快照验证、同步策略、后台协调器和加密测试。
- `tools/`：资源生成与验证工具。
- `docs/verification.md`：实际检查结果和未覆盖事项。

开发 API 参考：[Chrome Service Worker](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/basics)、[Chrome Storage](https://developer.chrome.com/docs/extensions/reference/api/storage)。

迁移保护补充：有自定义词库、旧书本文本/页码、旧棋局等无法等价转换的数据时，保留该旧脚本实例；新添加的内置组件仍为原生。快捷链接、书签及当日木鱼计数已映射到原生存储。
