# xTab 仓库强制指引

继承上级工作区 `AGENTS.md`。开始任务前读取 `CHANGELOG.md`；完成后在顶部按北京时间 `YYYY-MM-DD HH:MM:SS` 追加需求、改动和验证摘要。历史重复记录合并为关键决策，不保留流水账。

## 开发与验证

- 使用 Node.js 22.12+、pnpm 11.10.0；正式桌面入口为 `src/App.vue` 与 `src/desktop/`，共享组件运行时在 `native/`，随扩展内置的组件源码在 `src/desktop/open-widgets/`（仅时钟与搜索），云组件由组件商城下发，公开使用和开发说明在 `site/`。
- 按改动运行 `pnpm test`、`pnpm typecheck`、`pnpm lint`；涉及打包再运行 `pnpm build`。只做本地验证与提交，不推送、不部署，除非用户明确要求。
- 删除代码前核对正式入口、动态加载、测试、资源生成与数据迁移调用；无静态引用不代表用户配置中的动态资源可以删除。
- 默认桌面唯一业务来源是后端默认文件，使用 `pnpm defaults:sync` 生成 `src/default-desktop.json`，不得单独手改副本；发布仍须通过 `defaults:validate` 与 `defaults:check-cloud`。
- 不维护 `docs/` 目录。项目约束集中在本文件，公开说明维护在 README 与 `site/`；生成报告写入忽略目录 `artifacts/`。媒体审计输出在 `artifacts/audits/`，固定发布范围在 `tools/media-release-assets.json`，审计结果不能自动改变发布清单。

## 后台常驻与跨页面消息：能力契约

- `@background`（可省略值或写 `true`/`self`）声明组件入口源码可运行在隐藏后台上下文；同一源码用 `GM_info.view === 'background'` 区分后台入口。`@backgroundAutoStart true` 仅表示声明允许自动启动，实际默认关闭，需要用户显式同意并持久化保存开关后才会在浏览器启动/扩展更新时恢复，不得自动开启。
- 组件商城对声明 `@background` 的组件卡片与详情显示「后台运行」标记；云端列表无源码时由后端公开视图返回 `background` 布尔字段，前端 `plugin-service` 与商城同时按源码兜底解析，闭源组件也必须保留标记；不增加独立设置页。
- 后台必须使用单个共享 `offscreen.html` 宿主（Chrome 每个扩展同时只允许一个 offscreen 文档；reasons 使用 `IFRAME_SCRIPTING`，不使用静音 30 秒后自动关闭的 `AUDIO_PLAYBACK`）；组件仍在 `sandbox/widget.html` 无同源 iframe 中运行，禁止把组件源码加载到扩展页面直接执行。
- 后台身份绑定桌面组件实例（`storageComponent = scriptStorageId || 实例 id`），每个实例最多 1 个后台、全局最多同时运行 4 个；桌面组件移除或草稿删除默认停止后台并在空闲时关闭 offscreen 文档，但不得主动删除 `GM_storage` 业务数据。
- 后台/页面消息统一普通 JSON，单条上限 256 KB，超限显式报错而非截断；`GM_onBackgroundStop` / `GM_onDispose` 仅为同步 best-effort 收尾，不保证浏览器强关或扩展更新时执行，关键状态应随时保存。
- 需要可见界面、音频、画中画或用户手势的能力必须走 `GM_openPage` 独立页与 `GM_pagePostMessage` / `GM_onPageMessage`（详情需要无边框画中画或独立浮出窗口时使用卡片视图的 `GM_openDetailForm`，不支持或被拦截时回退页内详情），不得依赖隐藏后台实现画中画或自动弹页。仅 Chromium 扩展支持后台上下文；Firefox 包移除 `offscreen` 权限并明确拒绝，网页版与编辑器预览同样拒绝；公开说明同步维护在 `site/assets/js/widget-doc-data.js`。

## 弹窗视口约束：强制契约

- 所有宿主与组件弹窗（含详情、确认框、抽屉、选择面板及组件内嵌弹层）的外框宽高不得超过当前可用视口；iframe 内以自身视口/容器为准，不以物理屏幕分辨率为准。
- 必须同时限制宽、高，并计入边框、内边距、外边距和定位偏移；使用 `box-sizing: border-box`、视口上限及可收缩的 `min-width/min-height`，禁止固定最小尺寸突破视口。最大化也不得越界。
- 超出内容在弹窗内部滚动，flex/grid 内容区设置 `min-width: 0; min-height: 0`；标题、关闭/返回及确认操作须可见或可滚动到达，不能仅靠宿主遮罩滚动或裁切掩盖溢出。
- 拖动、调整大小、窗口缩放和屏幕旋转后重新约束尺寸及位置。验收至少覆盖常规桌面、320×240 矮小视口、窄 iframe、长文本/长列表、深浅主题和最大化状态。公开规范同步维护在 `site/assets/js/widget-doc-data.js`。

## 开发阶段版本策略

- 正式 1.x.x 前不要求兼容旧版宿主、旧 SDK 或旧协议，不新增旧版本分流或降级路径；组件与支持当前接口的宿主配套交付。
- 不得主动删除用户已有数据；必要的一次性数据迁移必须保留原数据，确认接收成功后才能清理旧副本。开发期策略不等于可以删除迁移保护。

## 组件配置存储：强制契约

开发、修改、审查或发布任何组件前，必须遵守以下规范；适用于官方组件、第三方组件、网页插件、卡片、详情页及示例。

### 唯一配置入口

- 所有组件配置归属于唯一的本地配置文档。当前 SDK 已提供 `GM_cloudStorage`，组件只能读写自身配置，不维护第二份权威副本、不替换整份文档。
- 配置 API 统一命名为 `GM_cloudStorage`，不提供其他别名；`GM_storage` 只用于与配置隔离的本地业务数据。若某运行环境尚未适配，必须明确报告阻塞，不能指导组件绕过规范。
- 配置调用路径不因登录或联网状态改变；不得直接访问配置云接口、读取宿主令牌或同步任务状态、自行定时同步、暴露“立即同步”。
- 配置的获取、更新、发送、重试和服务端交互均为宿主黑盒；不得向组件作者公开其时序、频率、内部协议或端点，也不作为 SDK 承诺。

| 方法 | 契约 |
| --- | --- |
| `GM_cloudStorage.getItem(key)` | 返回 `Promise<JSONValue>`；读取配置副本，缺失为 `null` |
| `GM_cloudStorage.setItem(key, value)` | 返回 `Promise<void>`；成功仅表示本地保存成功 |
| `GM_cloudStorage.removeItem(key)` | 返回 `Promise<void>`；删除自身配置键 |
| `GM_cloudStorage.keys()` | 返回 `Promise<string[]>`；列出自身配置键 |
| `GM_cloudStorage.onChange(callback)` | 返回取消监听函数；回调为 `{ key, remote }`，匹配键或 `key === null` 时重新读取 |

- 先注册监听再读初值，注册时不立即回调；通知不是上传回执，不得根据 `remote` 推断云端状态。回读不能覆盖较新的用户编辑，回调不得无条件写回同一键。
- 键为字符串，值为可序列化普通 JSON；不保存 Vue 代理、函数或循环引用。默认值只初始化缺失项，读取失败不等于缺失，不写空值或默认值覆盖原数据。

### 配置与业务数据分离

- 天气选城、新闻订阅/排序/布局/缓存有效期、影片偏好、备忘录显示和编辑偏好属于配置。新闻条目、榜单目录、天气实况/预报、影片列表、完整接口响应和缓存更新时间属于业务数据，不得写入 `GM_cloudStorage`。
- 所有组件统一执行“配置走唯一配置文档，数据走独立业务接口”。业务响应可使用 `GM_poll` 等隔离缓存，不参与配置云存储；缓存有效期是配置，缓存内容是数据。
- 备忘录条目、标题、正文和时间戳通过备忘录专用内部接口 `notesStorage` 保存，不进入配置或公共默认文档。该接口不属于通用 GM SDK，不在组件开发文档公开；提供同名 `getItem/setItem/removeItem/keys/onChange`，仅接受 `notes:v1`，值为 `{ version: 1, notes: [...] }`；条目至少有字符串 `id/title/content`。读取失败保留正文与编辑草稿，不写空列表覆盖。
- 默认天气偏好位于 `componentConfig.weather`（自动定位开关、手动城市和最近城市），新闻偏好位于 `componentConfig.hotSearch`；组件通过 `GM_cloudStorage` 的 `preferences` 读写，详情快照不得回滚当前偏好或恢复已删除配置。
- 共享 IP 城市通过只读 `GM_getLocation()` 获取 `{ status, source: 'ip', city }`；不可用为 `status: 'unavailable', city: null`，不返回原始 IP、不用 GPS、预览不暴露真实位置。组件不得重复定位或另建定位缓存，自动城市不得写入 `GM_cloudStorage`，手动选城和开关仍属于配置。
- 业务接口可以附带配置，但配置与数据必须明确分区，由宿主配置层校验处理；不得整包写入 `GM_cloudStorage`，不得以迟到响应、旧缓存或缺失字段覆盖/清空用户修改，也不得假定所有接口已支持附带配置。

### 验收与发布

- 检查多实例隔离、离线读写、配置变化通知、默认值不覆盖用户选择、迟到响应不覆盖新编辑、读取失败保留配置及正文。
- 检查业务数据与配置隔离、自动定位不可用及预览边界；本地保存成功不得显示为“云端已同步”。
- 不符合本契约不得验收或发布；历史实现不构成豁免。不得只改 API 名称而丢失已有配置或正文。
- 本清单是工程验收要求，不代表服务端已自动拦截；源码实现、本地构建、线上部署、云组件发布必须分别核验和报告。
