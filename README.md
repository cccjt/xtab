# xTab 新标签页

Chrome / Edge Manifest V3 新标签页扩展，支持自定义桌面、网址分组、实用组件和 Markdown 备忘录。账号、备份与云同步使用云创未来服务。第三方资源来源与适配说明见 [NOTICE.md](NOTICE.md)。

## 安装与运行

1. 在 Chrome 的 `chrome://extensions` 或 Edge 的 `edge://extensions` 开启开发者模式。
2. 选择“加载已解压的扩展程序”，选择本项目的 **dist** 目录。
3. 新开标签页即可使用；浏览器询问是否保留新标签页变更时选择保留。

交付包为 `artifacts/xtab-1.1.0.zip`，解压后选择包含 `manifest.json` 的目录。它是未签名的开发者加载包，不是应用商店签名 CRX。

开发环境：Node.js 22.12+、pnpm 11.10.0。

```powershell
pnpm install --frozen-lockfile
pnpm test
pnpm build
pnpm dev
```

网页预览地址为 `http://127.0.0.1:5173/newtab.html`。网页预览只使用本地数据，登录和浏览器书签功能需安装扩展。修改代码后重新 build，再在扩展管理页点击重新加载。

重新生成分发包：

```powershell
New-Item -ItemType Directory -Force artifacts
Compress-Archive -Path dist/* -DestinationPath artifacts/xtab-1.1.0.zip -Force
```

## 网页版发布

网页版固定地址为 `https://xtab.ycwlsoft.com/`，由 GitHub Actions [`.github/workflows/deploy-web.yml`](.github/workflows/deploy-web.yml) 自动构建发布。推送 `main` 且改动涉及网页版源码时触发，也可在 Actions 页手动运行。

- 发布目标：`deploy-host.invalid:2222` 的 `/datas/wwwroot/site.example.invalid`，与后端 Jenkins 使用同一套 SSH 账号密码认证。
- GitHub Secrets 需配置 `S2_SSH_USER`、`S2_SSH_PASSWORD`；流水线用 `rsync --delete` 同步 `dist/`，并保留 `.well-known/` 证书校验目录。
- 服务器 Nginx 已配置：站点根目录为上述发布目录，入口为 `newtab.html`；GitHub Actions 只同步静态文件，不修改 Nginx。
- 官网产品介绍页为 `https://www.ycwlsoft.com/products/xtab`（页面源码在 `ycwl-home-nuxt`）。
- Web 版本地数据可用，登录与书签功能仍需安装扩展。

## 原版界面与适配范围

- 原版壁纸、字体、六个分组、搜索、时钟、混合尺寸网格、文件夹、右键菜单、拖拽与设置面板。
- 原版自定义文字 / 图片图标；本地网站目录及便签、待办、日历、时钟、倒计时等组件目录。
- 单图标右键菜单提供宽度、高度滑块，按当前网格可用空间限制最大跨度；细轨道和白心蓝边圆点与设置页一致。组件内容沿用兼容模板，自定义尺寸随桌面保存。
- 自有账号登录、按用户隔离的桌面、完整便签和待办保存、版本冲突提示、JSON 备份及恢复副本。
- 自动迁移上一版桌面的分组、网站、便签和待办，迁移前保留原数据。

原版热搜、电影、AI、订阅支付、在线壁纸库等服务没有接入；新增原生天气等服务已有自有接口源码但尚未部署；相关内容显示不可用，不会伪造实时结果。组件目录提供本地可用项目，并非原版完整在线市场。网络内容、账号流程与原版存在这些明确差异，不能视为所有功能已经 1:1 完成。

本地上传壁纸按用户分别保存在浏览器 OPFS，只有本机可用；云端和导出备份使用内置壁纸替代本机文件地址。访客和账号桌面分开保存，登录后可主动导入访客桌面。令牌、密码、验证码、账号资料不进入快照。

设置优先保存在本机，账号面板显示当前分区及最近保存时间；重新打开账号桌面和恢复网络后重试云同步。存储分区、跨标签页保护、同步元数据及文件范围见 [本地设置与云同步](docs/local-settings.md)。

原版运行时在单独 iframe 文档中加载；其 localStorage 与便签表是每个页面独立的工作副本，只有通过父页和后台版本检查才能落盘。该同源 iframe 用于运行环境分隔，并非安全沙箱。

所有业务接口统一经宿主 `src/auth.ts` 访问 `https://api.ycwlsoft.com/app/*`，禁止绝对 URL、路径穿越及 HTTP 重定向。新增在线能力必须先在 `ycwlsoft-java` 实现明确的 Controller 协议，再由宿主接入；不要转发原版路径，也不要加入任意 URL 代理。

原版股票直连、搜索联想、测速、JSONP、OSS 上传/取色/缩放、版本检查、访客签名、订阅支付传输实现已移除；原 axios 替换为明确报错的兼容入口。原版内容适配器只提供本地目录，iframe 的 fetch/XHR 只允许本地资源，安装包 CSP 再限制接口域名及脚本、图片、字体、媒体等出口。搜索和网站快捷方式仍可正常打开外部网页。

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

`native/builtin-widget.js` 为 Vue 宿主，`native/builtin-runtime.js` 为固定模块运行入口；`native/panda-vendor` 是本地适配的参考资源，`tools/prepare-native-widgets.mjs` 离线生成 `public/builtin`。原生 iframe 是可信同源模块，不是用户脚本沙箱。原生接口经 `native-widget-service.ts` / `native-monitor-service.ts` 转到自有 Java 服务。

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

自定义源码和存储沿用现有桌面快照/备份；原生在线组件新增 `/app/xtab/widgets/*` 接口。真实扩展安装及账号云同步联调尚未完成。沙箱约定参见 [Chrome Manifest sandbox](https://developer.chrome.com/docs/extensions/reference/manifest/sandbox)。

## 自有后端

**唯一后端为同级 `ycwlsoft-java`**。Controller 位于 `app` 模块，Entity / Mapper / Service 位于 `account` 模块，由既有 `server` 聚合启动。扩展目录不维护第二套 Java 源码；此前用于交付的六个重复副本已核对一致后移除。

扩展只访问 `https://api.ycwlsoft.com`。认证沿用 `/app/auth/*`，RSA-OAEP SHA-256；普通用户可登录，管理员沿用已有客户端限制。

新增 `GET/POST /app/xtab/desktop`：服务端从登录态确定用户，POST 携带 `baseRevision` 并执行条件更新，版本不符返回 409。新增实体 `home_tab_desktop` 使用项目现有自动建表机制，每个用户一行，快照最大 1 MiB。协议支持旧版 schemaVersion=1 和原版结构 schemaVersion=2；新增 v2 校验与扩展保持一致。

**后端源码已写入并编译，尚未部署。** 正式启用云同步需要按现有流程部署后端，启动时创建新表，再用普通用户完成真实双设备联调。当前没有启动连接生产库的后端，也没有创建新表或写入生产业务数据。上线前扩展仍可离线使用；未部署时同步会显示接口错误并保留本地修改。

旧模块核查：原目录没有旧源码；生产库只读查询没有发现名称含 `xtab` / `newtab` 的表。无可删除目标，没有执行 DROP 或数据删除；保留 `xtab_config` 退役保护及共用账号、云盘。

## 目录与验证

- `src/`：原版宿主、v2 模型、旧格式迁移、后台消息协调、认证和同步。
- `public/`：Manifest、图标、参考前端与本地静态目录。
- `tests/`：快照验证、同步策略、后台协调器和加密测试。
- `tools/`：资源生成、只读旧表核查、无数据库的 Java 校验用例。
- `docs/verification.md`：实际检查结果和未覆盖事项。

开发 API 参考：[Chrome Service Worker](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/basics)、[Chrome Storage](https://developer.chrome.com/docs/extensions/reference/api/storage)。

工作区旧版残留检查见 [核查记录](docs/legacy-audit.md)。

迁移保护补充：有自定义词库、旧书本文本/页码、旧棋局等无法等价转换的数据时，保留该旧脚本实例；新添加的内置组件仍为原生。快捷链接、书签及当日木鱼计数已映射到原生存储。
