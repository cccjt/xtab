# xTab 脚本组件开发文档

一个组件就是一个普通 JavaScript 脚本，包含头部信息、界面、样式与交互，可以调用 xTab 提供的 GM 方法。将完整脚本粘贴到组件编辑器中，即可预览并添加到桌面。

## 1. 头部规范与支持范围

```javascript
// ==UserScript==
// @name 天气示例
// @description 在卡片显示天气摘要，点击查看天气详情
// @category 生活
// @size 1x2
// @version 1.0.0
// @author 作者名称
// @require vue3
// ==/UserScript==
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `@name` | 是 | 组件名称，也是默认详情标题；行必须存在，值可以为空 |
| `@description` | 是 | 组件用途说明；行必须存在，值可以为空 |
| `@category` | 否 | 分类：效率、生活、资讯、工具、开发、娱乐 |
| `@size` | 否 | 推荐尺寸，格式为行x列，均为 1-9；例如 `1x2` 对应左侧宽 2、高 1 |
| `@version` | 否 | 脚本版本 |
| `@author` | 否 | 作者名称 |
| `@require vue3` | 否 | 执行脚本前加载内置 Vue 3.5.26 完整全局构建，包含模板编译器 |
| `@match` | 否 | 可多行声明网页匹配规则，写法与浏览器 match pattern 一致，例如 `*://*.example.com/*` |
| `@exclude` | 否 | 可多行声明排除规则；命中排除的地址不运行脚本 |
| `@run-at` | 否 | 网页执行时机，支持 `document-start`、`document-end`、`document-idle`，默认 `document-idle` |

头部必须位于源码开头，允许前置 BOM 或空白行。每个已知字段只写一次，`@match` 与 `@exclude` 允许重复声明；字段名与 `vue3` 区分大小写，`@name` 与 `@description` 行必须存在，值可以为空，字段值为单行文本。编辑器左侧名称、简介、分类、推荐尺寸与右侧对应头部字段实时双向同步；旧脚本打开时自动补齐分类和尺寸。编辑未完成时保留源码输入，头部缺失、重复或格式错误时提示错误，不执行或保存脚本。右侧采用 JavaScript 语法配色，配色不改变源码内容。

声明了 `@match` 的插件同时是网页插件：安装后除桌面卡片外，还会在匹配的网页上运行并显示浮动球入口。这类插件标记为“仅扩展可用”，网页版商城只允许查看，网页版桌面只显示安装提示，不能添加或打开。

### 网页运行环境

网页插件运行在浏览器提供的用户脚本世界中：可以读写当前页面的 DOM，但看不到页面自身的 JavaScript 全局变量，也不会与其它插件共享变量。可用对象与桌面沙箱保持同一套命名：

| 方法 | 说明 |
| --- | --- |
| `GM_info` | 插件名称、版本、匹配规则、执行时机、当前地址和插件标识 |
| `GM_addStyle(css)` | 向当前页面插入样式，返回可自行删除的 `<style>` 元素 |
| `GM_storage.*` | 本地存储，按插件隔离，方法同桌面沙箱 |
| `GM_cloudStorage.*` | 账号云端存储；未登录时自动回落本地 |
| `GM_fetch(url, options?)` | 由扩展代发请求，可跨域；正文使用字符串，返回带 `text()` 与 `json()` 的响应 |
| `GM_openURL(url)` | 在新标签页打开 HTTP/HTTPS 地址 |
| `GM_registerMenuCommand(label, callback)` | 在浮动球面板注册可点击命令，返回取消注册的函数 |
| `GM_onDispose(callback)` | 页面离开前执行清理回调 |
| `GM_log(...args)` | 输出到控制台，不写入账号数据 |

浮动球只在当前页面有匹配插件时出现，展开后可查看生效插件、执行脚本命令、按站点临时停用，并调整球的位置、大小、透明度、展开方式与主题。脚本运行出错时球上显示红点，面板内保留最近 5 条错误摘要。首版只注入主框架，单页应用内部切换路由不会重新执行脚本，只会刷新面板里的生效列表。

- **只接收 JavaScript**：可直接操作 DOM，或使用 Vue 的 `setup()`、`template` 和响应式 API；不直接编译 `.vue`、TypeScript 或 JSX。异步逻辑写在 `async` 函数中，不使用顶层 `await` 或静态 `import/export`。
- **内置 Vue**：声明 `@require vue3` 后通过 `Vue` / `window.Vue` 使用内置库；不声明时不自动加载。按常规 Vue 写法创建界面，业务代码可直接调用 GM 方法。
- **独立运行**：每个组件拥有独立沙箱、DOM 和数据。脚本通过 GM API 请求网络与保存数据，不能直接读取桌面 DOM、账号令牌或扩展 API。
- **容量**：源码、本地存储、云端存储及桌面快照不设置额外固定大小额度，实际受浏览器与服务端可用资源影响。保存失败应显示原因并保留已保存内容，不截断数据。

## 2. 可用对象与内置方法

### 界面与运行信息

| 对象或方法 | 说明 |
| --- | --- |
| `root` | 当前组件的根容器，宽高由宿主随用户设置实时更新；卡片、详情与独立页都在其中渲染 |
| `GM_info` | 只读运行信息：`name`、`description`、`preview`、`view`、`route`、`data`、`size`、`theme`；桌面布局就绪时还提供 `viewport`、`cardBounds`、`cardRadius` |
| `GM_addStyle(css)` | 添加 CSS，返回可自行删除的 `<style>` 元素 |
| `GM_openDetail(options?)` | 打开详情，返回 `Promise<void>`；支持 `fullscreen:true` 铺满标签页，`width`/`height` 为百分比字符串或像素数（240–1920 / 160–1440），`resizable:true` 允许拖拽调整，`radius`（0–40），`header:false` 隐藏默认标题栏，`frame:true` 使用旧版边框、投影与遮罩 |
| `GM_setDetailOptions(options)` | 局部更新已打开的详情；选项同上，仅修改明确传入字段，未打开时拒绝 Promise |
| `GM_closeDetail()` | 关闭详情并回到卡片，返回 `Promise<void>` |
| `GM_setDetailFullscreen(boolean)` | 切换详情全屏，返回 `Promise<void>`；仅在详情中生效 |
| `GM_onLayoutChange(callback)` | 布局变化时通知 `{size,theme,viewport?,cardBounds?,cardRadius?}`，返回取消监听函数；不会重启脚本 |
| `GM_setSurfaces(rectangles)` | 声明最多 32 个 `{x,y,width,height}` 桌面浮动矩形，返回 `undefined`；单块宽度不超过 360px 和视口宽度减 32px，总面积不超过视口的 40%；传 `[]` 清除，预览中不创建浮窗 |
| `GM_getCard()` | 返回卡片外观与右键菜单句柄，用于修改卡片样式、增删自定义菜单项；沙箱没有同源权限，改动由宿主代理，独立页调用会抛错 |
| `GM_openPage(route?)` | 在真实标签页打开组件独立页；在独立页内调用等同于 `GM_setRoute(route)`，返回 `Promise<void>` |
| `GM_setRoute(route)` | 切换独立页路由并写入浏览器历史，返回 `Promise<void>`；卡片中调用会打开带该路由的独立页 |
| `GM_onRouteChange(callback)` | 路由变化后调用 `callback(route)`，返回取消监听的函数；注册时不立即回调 |
| `GM_onViewChange(callback)` | 视图切换后调用 `callback(view)`，返回取消监听的函数；注册时不立即回调 |
| `GM_onDispose(callback)` | 注册当前运行实例的清理回调，同步返回取消注册函数；用于卸载 Vue、断开观察器及清理自建资源 |
| `GM_onBeforeDetailClose(callback)` | 仅详情视图可注册，返回取消监听函数；正常关闭前按顺序等待异步回调，抛错或返回 `false` 阻止关闭并保留窗口，可用于关窗同步设置 |
| `GM_user()` | 返回 `Promise<{id, name, avatar} \| null>`；读取当前 xTab 账号，与备忘录共用登录态；访客返回 `null`，不返回令牌和手机号 |
| `GM_openAccount()` | 打开 xTab 登录/账号面板，返回 `Promise<void>`；用于 `GM_user()` 为 `null` 时引导登录 |
| `GM_openURL(url, options?)` | 在真实点击或键盘事件中打开 HTTP/HTTPS 网页，返回 `undefined`；`options.newTab` 默认 `true`，传 `false` 在当前标签页打开 |
| `GM_readFile(path, options?)` | 按相对路径读取插件包资源；`options.mode` 为 `dataurl`（默认）、`text`、`base64`，返回 `Promise<string>` |

`GM_user()` 的 `avatar` 是可直接用于 `img src` 的图片地址；`id`、`name`、`avatar` 只用于展示身份和判断是否登录，不是鉴权凭据。登录或切换账号后桌面组件会重新运行，重新读取即可；需要保护的数据请使用自己的后端鉴权。

`GM_info.view` 表示当前沙箱的视图：卡片为 `'card'`，新建详情沙箱为 `'detail'`，独立页为 `'page'`。各实例直接按这个值初始化布局；打开详情不会把原卡片实例切换成详情，不应依赖 `GM_onViewChange` 创建详情界面。`GM_info.route` 是当前独立页路由，卡片和详情中为空字符串。`GM_info.preview` 表示是否处于编辑器预览。`GM_info.data` 是初始业务数据副本，修改它不会自动保存。

每个沙箱在 root 就绪、声明的内置库加载完成后执行一次脚本。卡片与详情使用独立沙箱；关闭详情会清理并销毁详情实例，卡片继续运行。重新运行源码、停用或删除组件、结束预览时，也会清理对应实例。调整详情尺寸不会重建实例。GM_onDispose 清理回调按注册顺序各执行一次，同步完成，不等待异步保存；单个回调抛错不影响其他清理。宿主自动释放该实例的 GM 监听与调度任务。浏览器强制关闭或崩溃时不保证回调执行，业务数据应在修改时保存。

需要“修改即时生效、关闭详情时同步”的组件，可在详情注册 `GM_onBeforeDetailClose(async () => { await syncSettings(); })`。右上角关闭、Esc、点击弹窗外部、`GM_closeDetail()` 和 AI `widget.detail.close` 都会等待该回调，期间存储 RPC 仍可使用；重复关闭合并为同一次请求。同步失败或 15 秒超时保留窗口并提供重试，AI 调用收到错误。无修改时应直接返回，避免重复云端写入。不要在关闭前回调里再次调用 `GM_closeDetail()`，以免相互等待。此机制不拦截组件被强制停止、源码热更新、页面刷新、浏览器关闭或崩溃；需要覆盖这些场景的数据仍应在编辑时保存。

`size` 使用“行x列”格式，例如 `1x1`、`2x4`；`theme` 为 `light` 或 `dark`。浮动矩形与 `cardBounds` 使用视口 CSS 像素，`viewport` 包含 `width`、`height`。浮动内容应挂载到沙箱 `document.body`（Vue 可用 Teleport），使用固定定位；宿主自动将 `root` 放在原卡片位置，只让卡片和声明矩形接收鼠标事件。详情中浮窗应自行隐藏。不要搬动或另建 iframe。

### 卡片外观

`GM_getCard()` 返回一个固定的句柄对象，用来修改**卡片视觉外层**（桌面上的图标卡片外壳，编辑器预览中的预览框）。沙箱没有同源权限，拿不到真实 DOM，所有修改都由宿主代理执行。

| 方法 | 说明 |
| --- | --- |
| `card.style.setProperty(name, value, priority?)` | 设置内联样式；`name` 支持 `box-shadow` 或 `boxShadow`，内联样式可直接覆盖普通宿主样式，遇到带 `!important` 的规则时再把 `priority` 传 `'important'` |
| `card.style.removeProperty(name)` / `card.style.getPropertyValue(name)` | 移除或读取本实例设置过的样式 |
| `card.classList.add/remove/toggle/contains` | 增删卡片外壳类名；`toggle(name, force?)` 返回布尔值 |
| `card.setAttribute(name, value)` / `card.removeAttribute(name)` / `card.getAttribute(name)` | 读写卡片外壳特性，拒绝 `class`、`id`、`style`、`slot` 与 `on*` |
| `card.menu.add({ label, divider?, disabled?, title? }, onClick)` | 在卡片右键菜单末尾追加一项，返回可 `update(patch)` / `remove()` 的项句柄；点击回调在脚本内执行 |
| `card.menu.remove(item)` / `card.menu.clear()` | 移除指定菜单项或清空该卡片注册的全部菜单项 |

```javascript
// 去掉卡片本体的投影与鼠标划过时的阴影；内联样式即可覆盖宿主悬停规则。
GM_getCard().style.setProperty('box-shadow', 'none');
```

```javascript
// 给卡片右键菜单加「属性」，点击后在详情里渲染自己的设置面板。
const property = GM_getCard().menu.add({ label: '属性', divider: true }, () => {
  void GM_openDetail({ width: 420, height: 320 });
});
// 需要时更新菜单项：property.update({ label: '设置' }); 移除：property.remove();
```

- 只允许外观修饰。`position`、`inset`、`top/right/bottom/left`、`z-index`、`width/height`、`min-*`、`max-*`、`margin*`、`display`、`visibility`、`pointer-events`、`overflow*` 会被直接拒绝，避免卡片接管桌面布局或覆盖其他内容。
- 单实例最多设置 32 项样式、32 个类名、16 个特性；名称非法时同步抛错，超出上限的修改忽略。
- 停止、暂停、重新运行或删除组件时，宿主撤销本实例的全部修改，新实例从默认外观开始。
- `GM_addStyle` 只作用于沙箱内部，不能影响卡片外壳；类名和特性只有宿主或主题样式命中时才有视觉效果。
- 独立页（`GM_info.view === 'page'`）没有桌面卡片，调用 `GM_getCard()` 会抛错；需要兼容时先判断视图。
- 自定义菜单项追加在卡片右键菜单末尾，点击后宿主先关闭菜单再回调脚本；单卡片最多 16 项，名称最多 40 字。
- 菜单项随脚本停止、暂停、重新运行或组件删除一起移除，不需要脚本自己清理。

### 插件包与资源

桌面组件除了单文件源码，还支持上传 zip 插件包：

```
manifest.json   名称、简介、版本、分类、推荐尺寸与 entry 入口
main.js         entry 指向的入口脚本，必须带完整 UserScript 头部
assets/...      可选资源，任意相对路径与文件类型
```

- 开发者始终写相对路径，例如 `<img src="./assets/logo.png">` 或 `GM_readFile('assets/data.json')`；上传后整包缓存到本机，断网也能使用。
- 运行前宿主会把源码中静态写死的相对路径替换为本机 data 地址，不需要拼接服务器域名。拼接出来的动态路径用 `GM_readFile(path, options?)` 读取，`options.mode` 支持 `dataurl`（默认）、`text`、`base64`。`GM_fetch('assets/data.json')` 与 `GM_loadLibrary('assets/lib.js')` 也接受包内相对路径，其中 `GM_fetch` 的相对路径只支持 GET。
- 插件的「开源状态」在编辑器与上传页切换，可随时修改、不进入审核。开源时其他用户可以在详情页查看源码并下载原始 zip；闭源时详情页不展示源码、不提供下载，只能安装使用。闭源运行包由服务端 AES 加密下发，客户端解密后执行，但浏览器端无法绝对防止有能力的用户提取，闭源只作为提高门槛的可见性控制。
- 闭源插件的源码只在市场运行包中加密下发；详情页与导出接口都不提供源码。

### 存储

**推荐使用 `GM_cloudStorage` 保存城市选择、偏好等用户数据**：已登录时读写当前账号的云端数据，每次修改立即提交；未登录时自动调用对应的 `GM_storage` 本地方法。脚本无需判断登录状态，两者的方法、参数和返回值一致；读写通过 `await` 调用，监听方法同步返回取消函数。

| 本地方法 | 云端方法 | 返回值与行为 |
| --- | --- | --- |
| `GM_storage.getItem(key)` | `GM_cloudStorage.getItem(key)` | `Promise<JSONValue>`；读取数据副本，缺失返回 null |
| `GM_storage.setItem(key, value)` | `GM_cloudStorage.setItem(key, value)` | `Promise<void>`；保存数据 |
| `GM_storage.removeItem(key)` | `GM_cloudStorage.removeItem(key)` | `Promise<void>`；删除键，键不存在时无操作 |
| `GM_storage.keys()` | `GM_cloudStorage.keys()` | `Promise<string[]>`；列出键，不保证顺序 |
| `GM_storage.onChange(callback)` | `GM_cloudStorage.onChange(callback)` | 同步返回取消监听函数；本地存储仍会通知其他标签页的变化，云端存储只通知本页自身写入 |

键使用字符串，值使用普通 JSON：null、布尔、有限数字、字符串、数组或普通对象，不包含函数、循环引用、BigInt 或 Vue 响应式代理。不同组件实例的数据相互隔离，改名不改变数据归属。

| 运行状态 | GM_cloudStorage 的行为 |
| --- | --- |
| 已登录 | 按账号和组件实例读写云端；setItem、removeItem 立即发起同步，Promise 完成表示服务端确认成功，无需等待桌面整体保存 |
| 未登录 | 读写和监听使用 GM_storage 的对应方法及同一份本地数据；写入或删除完成表示本地保存成功 |
| 编辑器预览 | 两个存储对象均操作同一份临时本地副本，不修改桌面数据或账号云端数据 |

宿主在每次调用时判断登录状态；调用开始后固定账号与存储目标，账号变化时不将进行中的写入转交给另一个账号。登录后的读取以当前账号云端数据为准，未登录期间的本地数据保留，不自动覆盖云端数据。异步提交指修改立即上传云端；云端不再轮询其他设备或标签页的变化，需要最新数据时在页面/组件打开时重新 `getItem`。

`onChange` 注册时不立即回调。云端存储只在本页实例成功写入或删除后回调，event 的 `remote` 固定为 false；不再轮询云端，也不会收到其他设备、其他标签页、登录切换或断线重连产生的远端变化。`GM_storage` 本地存储仍保留低频快照检查，其他标签页写入时回调的 `remote` 为 true。保存失败不发送成功通知。

通知用于提示本页数据已落盘，不是操作日志。回调只更新界面，不无条件写回同一键。取消函数可重复调用，回调抛错或返回的 Promise 拒绝由组件错误提示显示，不撤销已成功的保存。

`GM_storage` 始终读写本地，适合设备相关设置和缓存，方法完成不代表桌面云同步完成。`GM_poll` 的请求缓存仍保存在本地，不随每次天气更新写入云端。

同一键后写覆盖，不自动合并；参数、读取、保存等失败均拒绝 Promise，使用 `try/catch` 处理，保存失败保留原数据。已登录时的网络或鉴权失败会报告错误，不作为“未登录”静默改写本地。读取结果修改后须显式写回；需要区分已保存的 null 和缺失键时，可用 `keys()` 检查。

### 网络与在线库

| 方法 | 说明 |
| --- | --- |
| `GM_fetch(url, options?)` | 浏览器直连 HTTP/HTTPS 地址，返回 `Promise<GMResponse>`，无需登录 xTab，不经过服务端代理 |
| `GM_loadLibrary(url)` | 下载并执行浏览器全局 JavaScript 库，返回 `Promise<void>`；完成后从 `window.库名` 访问导出 |

`GM_fetch` 支持以下选项：

| 选项 | 说明 |
| --- | --- |
| `method` | 默认 GET，支持浏览器 Fetch 接受的 HTTP 方法；GET/HEAD 不传正文 |
| `headers` | Headers、键值对数组或普通对象，支持 Authorization、自定义鉴权头；Cookie 等浏览器管理的头遵循浏览器规则 |
| `body` | 字符串、URLSearchParams、FormData、Blob、ArrayBuffer、二进制视图或 null；JSON 自行序列化，FormData 的 Content-Type 由浏览器生成 |
| `credentials` | 默认 omit，可选 same-origin / include；是否携带目标站点凭据由浏览器策略决定 |
| `mode` / `redirect` / `cache` | 遵循 Fetch 语义，分别默认为 cors / follow / default |
| `signal` / `timeout` | AbortSignal 主动取消；timeout 为非负有限毫秒数，默认 0，不设置额外超时 |

响应提供 `status`、`statusText`、`ok`、`url`、`redirected`、`type` 和小写键名的 `headers` 普通对象，以及可重复调用的 `text()`、`json()`、`base64()`、`blob()`、`arrayBuffer()`。完整接收正文后返回，取消与超时覆盖正文接收过程。HTTP 错误通过 `ok` 判断；网络失败、取消和超时拒绝 Promise，后两者的错误名称为 `AbortError` 和 `TimeoutError`。

扩展跨域请求取决于浏览器授予的站点权限；普通网页受 CORS 约束。支持公网、本机和局域网地址，实际仍遵循浏览器的协议、权限与网络策略。不设置额外域名白名单、请求与响应大小额度；正文读取受可用内存影响。浏览器不透明响应不暴露状态、头部与正文，`no-cors` 不能使正文可读。

在线库通过 GET 直连下载，默认不带浏览器凭据并跟随浏览器允许的跳转；应返回 HTTP 2xx 的非空 JavaScript 文本。使用 UMD、IIFE 或普通全局脚本，加载完成后按库的常规用法使用。相同 URL 在当前组件中只执行一次，有依赖关系的库顺序 `await`。下载失败可重试，执行中途出错后重新运行组件；GM 方法不会自动成为库的全局变量，库需要时通过参数或回调传入。

建议使用带明确版本号的库地址，避免上游更新改变脚本行为；始终 await 加载完成后再访问导出。多个调用同时加载同一 URL 时共用一次加载，失败后可再次调用；库仅在当前沙箱执行，重新运行脚本时重新初始化。

### 定时更新与本地缓存

`GM_poll(options)` 向框架的统一调度器注册一个带本地缓存的任务，返回 `{ refresh, stop }`。适合天气、汇率等定期更新的数据，纯 JavaScript 与 Vue 使用相同方法。脚本只提供取数和展示逻辑，计时器、到期判断、缓存与恢复均由框架负责，无需自行使用 setInterval 或 setTimeout 轮询。

| 参数 | 说明 |
| --- | --- |
| `key` | 非空字符串，标识本组件的一份缓存，例如 `weather:hangzhou:celsius:v1`；城市、单位或数据格式不同应使用不同 key |
| `interval` | 数据有效期及成功更新后的刷新间隔，单位毫秒，正有限数值 |
| `retryInterval` | 失败后的重试间隔，单位毫秒，正有限数值，默认与 interval 相同 |
| `load({ signal })` | 异步取数函数，返回经过业务校验的普通 JSON 数据；可调用 `GM_fetch` 并传入 signal |
| `onData(data, info)` | 收到缓存或新数据时更新界面；info 包含 `updatedAt`（毫秒时间戳）、`fromCache`、`stale`（是否过期） |
| `onError(error)` | 读取缓存、取数或写入缓存失败时通知脚本，用于显示错误；不会清空已有数据 |

`load`、`onData` 为必填函数，`onError` 可选，未提供时错误由组件错误提示显示。参数无效时同步抛错；注册后的自动执行错误通过 `onError` 反馈，不产生无人处理的 Promise 拒绝。

| 场景 | 系统行为 |
| --- | --- |
| 首次运行，没有缓存 | 立即取数，成功保存到本地后通知 onData |
| 缓存未到期 | 直接通知 onData，并在剩余有效期结束后请求；读取缓存不延长有效期 |
| 缓存已到期 | 先通知 onData 展示旧数据并标记 stale；没有重试等待时发起一次刷新 |
| 刷新成功 | 数据、成功时间 updatedAt 和下次执行时间 nextRunAt 一起写入本地，清除重试状态，再通知 onData |
| 请求或缓存写入失败 | 保留原数据和成功时间，通知 onError，记录重试状态与绝对重试时间 nextRunAt，到期后重试 |
| 打开详情或调整尺寸 | 使用当前数据和任务，不额外请求、不重建定时器 |
| 浏览器重开、页面重开或休眠恢复 | 恢复本地 nextRunAt，与系统当前时间比较；未到期等待剩余时间，已到期执行一次，不重置间隔、不补发错过的每一轮请求 |

**框架调度规则**：

- 同一桌面运行环境内的所有 GM_poll 任务由宿主统一管理，按最近的 nextRunAt 安排唤醒，不给每张卡片创建独立循环计时器。到期后由框架通知仍在运行的脚本执行 load；同一任务执行中不重复派发。
- 时间依据是宿主的系统时间 `Date.now()`，保存毫秒时间戳，不保存剩余倒计时。成功时设置 `nextRunAt = updatedAt + interval`；失败时设置 `nextRunAt = 失败时的系统时间 + retryInterval`，不修改原 updatedAt。
- 调度器每次唤醒都重新比较系统时间与 nextRunAt，等待时间为 `Math.max(0, nextRunAt - Date.now())`。重新打开浏览器、注册同一任务、读取缓存、切换详情都不把 nextRunAt 改成“现在 + interval”。
- 框架在恢复运行、页面重新可见时检查到期任务，并统一定期校准系统时间，处理休眠、计时器延迟和系统校时。系统时间前进导致过期时只执行一次，回拨时等待保存的绝对时间；时区变化不改变时间戳。计时器仅用于唤醒，不通过累计 tick 判断是否到期。

例如 10:00 更新成功、间隔 2 小时，保存 nextRunAt 为 12:00；11:30 重开浏览器只等待 30 分钟，13:00 重开则立即更新一次。若 13:00 请求失败、重试间隔 10 分钟，则保存 13:10；13:05 再次打开仍在 13:10 重试。

缓存数据、updatedAt、nextRunAt、失败时间及生效的 interval/retryInterval 按“持久化组件 ID + key”保存在框架本地存储中，与 `GM_storage` 的业务键独立；组件 ID 不因浏览器重启或脚本重新运行改变。读取失败时报告错误并尝试取数，无效缓存按缺失处理。本地存储不可用时，当前运行期间仍按内存中的时间调度，重新打开后无法保证恢复缓存及执行时间。预览使用临时缓存与独立调度记录，不写入桌面组件。

重新注册时若间隔配置改变，正常任务以原 updatedAt 加新 interval 计算 nextRunAt，重试任务以原失败时间加新 retryInterval 计算；已经到期则执行一次，不以注册时间重新计时。数据格式改变时使用新的 key，避免把旧缓存当成新格式。

任务只在组件运行时执行；关闭页面、浏览器或停用组件会释放当前运行任务，保留本地缓存和 nextRunAt，不暂停或顺延绝对到期时间。再次运行脚本时，GM_poll 重新绑定 load、onData 等回调并恢复调度；不持久化函数，也不在浏览器关闭期间执行请求。

- `task.refresh()` 返回 `Promise<void>`：未到期时使用缓存，到期时请求；处于重试等待时展示已有缓存，没有缓存则拒绝为 RetryPendingError，并通过 onError 提示重试时间。`task.refresh({ force:true })` 可忽略有效期与重试等待主动请求。完成表示本次数据已交给 onData，失败会通知 onError 并拒绝 Promise，调用方需处理异常。
- 同一脚本实例内相同 key 共用一个任务和进行中的请求。重复注册返回已有任务，不替换原配置与回调；在初始化时注册一次，后续使用返回的句柄。不同标签页不保证合并请求。
- 初始化的缓存读取、手动刷新和缓存写回由同一任务协调；初始化期间的 refresh 等待读取完成后再判断，进行中的取数共用一次请求，迟到的旧缓存或旧响应不能覆盖新结果。
- `task.stop()` 返回 `undefined`，可重复调用：从调度器注销当前任务、取消进行中的请求，保留缓存及 nextRunAt。停止后丢弃未完成请求的结果，不再更新缓存或回调；等待中及随后通过旧句柄调用的 refresh 均拒绝为 AbortError，主动停止不触发 onError。旧句柄不能重启任务，也不影响相同 key 新注册的任务。
- 切换城市时先停止旧任务，再使用新城市的 key 注册任务；取数函数捕获固定城市参数，避免迟到响应覆盖新城市。Vue 应用卸载或脚本主动拆除界面时调用 stop，关闭详情无需停止。
- onData 或 onError 回调自身抛错按脚本错误显示，不再次调用 onError，不回滚缓存，也不触发重复网络请求。refresh 的成功或失败由缓存和取数操作决定，不受界面回调异常影响。

[查看不依赖 Vue 的定时天气示例](examples/weather-polling.js)：每 2 小时更新，失败后 10 分钟重试，展示缓存时间、过期提示和手动刷新。示例需要填写真实接口地址与对应的数据字段。

### 预览与错误提示

编辑器预览支持卡片、详情、Vue、网络和在线库，`GM_storage` 与 `GM_cloudStorage` 共用临时本地副本，`GM_openURL` 不打开网页。预览中的网络请求会真实发送，调试写接口时使用测试数据。同步操作使用 `try/catch`，异步操作使用 `await` 与 `try/catch`，失败信息应在界面可见。

在 IDE 中维护普通 `.js` 文件。使用本地 HTML 或 Vite 预览时，创建可调整宽高的 root，通过开发专用适配层提供脚本用到的 GM 方法；本地适配层的存储和网络行为由开发者模拟，不接入真实账号。可在开发页面加载 Vue 全局构建，业务脚本仍按相同方式调用 API。最终只将包含头部的业务脚本交给 xTab，开发适配层不随脚本提交；容器布局在 xTab 预览中验证，扩展网络权限、真实云同步和持久化调度在桌面中验证。

调试直接使用 console.log / warn / error 和浏览器开发者工具；同步异常、未处理的 Promise 拒绝及 GM 回调错误由宿主关联到当前组件显示。异步初始化需自行 await，并在界面中显示加载状态。

## 3. 卡片显示规范

卡片宽度和高度均至少 **2 格**，最小为 **2×2**。用户可以动态设置宽高，分别选择 2、3、4 格及桌面允许的更大值，不要求正方形。格数只是桌面的布局单位，不对应固定像素，也不决定脚本的布局模式。

采用**随容器变化的流式布局**：宿主为沙箱和 `root` 提供实时、明确的可用宽高；脚本用 `width:100%; height:100%; box-sizing:border-box` 填充容器，不写死卡片像素宽高、宽高比或最小像素尺寸。内容不能反向撑大桌面卡片。

- 内容用 flex 自动换行或 grid 自适应列排列，空间足够时并排，不足时自然换行；不要按 2×2、3×2 等组合枚举模板，也不按格数推算像素。
- `root` 设置 `container-type:size` 后，内部可用 `cqw`、`cqh` 配合 `clamp()` 调整字号与间距；同时参考宽度和高度，避免宽而矮的卡片字号过大。字号上下限是可读性约束，不是卡片尺寸。
- DOM 布局由 CSS 自动更新；图表、Canvas 等需要尺寸计算时使用 `ResizeObserver` 监听 `root` 的实际内容宽高，尺寸为零时暂停绘制，界面卸载时取消监听。不要只在初始化时测量，也不要只监听浏览器窗口变化。
- 用户连续调整宽高时保持同一个脚本实例、DOM 和数据，只重新排版或重绘；不重新挂载应用、不重建 GM_poll 任务、不发起网络请求。长文本换行或省略，空间仍不足时在容器内部滚动，保证详情入口和错误提示可访问。

- **显示摘要**：天气卡片显示城市、当前温度、天气状况和更新时间；逐小时预报、趋势与设置放在详情。
- **适应尺寸**：检查 2×2、3×2、4×2、2×3、2×4、3×3、3×4、4×3、4×4 及更大尺寸；还应改变桌面单格大小和间距，并连续调整卡片宽高，检查长城市名、加载和失败状态。详情关闭后适应卡片当时的实际尺寸。
- **点击行为**：需要详情时，由脚本在点击事件中调用 `GM_openDetail()`。整张卡片可使用 button；内部另有按钮或链接时，使用独立控件并阻止事件冒泡，不嵌套 button。
- **状态反馈**：加载、空数据和失败均显示简短提示；刷新失败时保留已有数据。演示数据必须明确标注，不能表现为实时结果。
- **样式与交互**：通过 `GM_addStyle` 添加样式，保留按钮焦点与输入标签。外部文本使用 `textContent` 或 Vue 插值，避免直接拼入 HTML。

组件只负责自己的内容。桌面的拖动、右键菜单和尺寸调整由宿主处理；脚本不覆盖这些桌面操作，也不访问外层页面来制造弹层。需要调整卡片外观或追加自定义菜单项时使用 `GM_getCard()`。

## 4. 点击后的详情显示规范

详情是覆盖桌面的弹层，不局限于卡片矩形，也不受卡片格数约束。宿主提供遮罩、以 `@name` 为默认标题的标题栏、关闭按钮和响应式尺寸；窄屏（≤720px）自动全屏显示，桌面端标题栏提供全屏按钮。脚本按详情容器的实际宽高显示正文，无需自行实现桌面级遮罩或固定像素尺寸。

1. 用户点击卡片，脚本调用 `GM_openDetail()`；宿主创建独立详情沙箱，以 `GM_info.view === 'detail'` 执行同一源码。原卡片保留 `'card'` 视图，打开期间宿主暂停其轮询，关闭后恢复。
2. 脚本根据视图显示详情布局，例如城市切换、当前天气指标、逐小时与未来几天预报。长内容在详情正文内滚动，小屏幕自动换行。
3. 用户点击宿主关闭按钮、遮罩、按 Esc，或脚本调用 `GM_closeDetail()` 后，视图回到 `'card'`。宿主管理弹层焦点，关闭后恢复到触发控件；有内层弹窗时 Esc 先关闭最上层。
4. 卡片与详情不共享 JavaScript 变量。用户设置应通过 `GM_storage` 或 `GM_cloudStorage` 保存；各实例自行读取并按所用存储的通知规则刷新，不能假设关闭详情自动同步内存。

`GM_openDetail()` 在宿主弹窗打开后完成 Promise，不保证详情脚本、网络数据或图片已加载。`GM_closeDetail()` 销毁详情并恢复卡片。使用 `GM_info.view` 初始化界面，不依赖卡片收到详情视图通知。重复打开已打开的详情不会重建实例，只合并本次明确传入的选项；关闭后再次打开使用该次参数与默认值。视图监听需在应用卸载时取消，不要依赖关闭页面时保存数据。

### 详情参数与模板

```javascript
// 打开即铺满标签页，隐藏宿主标题，保留还原后的窗口尺寸。
await GM_openDetail({ fullscreen: true, header: false, width: '90%', height: '88%', resizable: true, radius: 16 });
// 局部更新不会把 header:false 重置为默认值。
await GM_setDetailOptions({ fullscreen: false });
await GM_closeDetail();
```

上述 await 写在 async 函数中。`fullscreen` 默认 false，表示标签页内最大化，不调用浏览器 F11；小屏仍自动铺满。`header` 默认 true，`frame` 默认 false，默认尺寸 960×760、圆角 18px。数字超出支持范围时夹紧；类型错误或未知字段拒绝请求，整个更新不生效。隐藏标题栏的组件应自行提供关闭按钮。`GM_setDetailFullscreen(boolean)` 继续可用。

动态内容优先使用百分比 `width:'90%'`、`height:'88%'`，按标签页视口宽高计算；支持大于 0、不超过 100 的十进制百分比字符串，拒绝 `calc(...)` 和其他 CSS 单位。旧像素数字继续支持。普通窗口至少 240×160，并保留每边 20px 安全间距；视口不足时优先保证不溢出，`100%` 同样受安全间距约束。需要真正铺满页面用 `fullscreen:true`。

`resizable` 默认 false，设为 true 后显示右下角手柄，支持鼠标/触控拖拽和方向键调整（每次 10px，Shift 为 50px）。全屏及小屏自动全屏时暂不提供手柄；设为 false 立即停止拖拽。拖拽只修改当前打开会话的尺寸，不重建详情、不保存桌面布局，百分比声明调整后仍保留百分比，关闭重开使用新一次声明值。AI `detail.resizable` 表示当前可否缩放，`detail.resizing` 表示拖拽进行中。

可直接复制完整源码：[普通窗口](https://xtab.ycwlsoft.com/dev/templates/detail-window.js)、[无标题窗口](https://xtab.ycwlsoft.com/dev/templates/detail-custom.js)、[全屏应用](https://xtab.ycwlsoft.com/dev/templates/detail-fullscreen.js)。本仓库文件位于 `public/dev/templates/`。

### AI 调试详情

通用 `xtab-ai` 桥接支持 `widget.detail.open`、`widget.detail.close`、`widget.detail.update`、`widget.runtime.status`，参数为 `{tabId,itemId,options?}`，打开/更新选项与 GM API 相同。扩展必须指定准确 tabId，多个页面不能自动猜测；网页桥接只控制自身页面，不传 tabId。每条命令外层仍指定 browserId，HTTP `/events` 也按该 ID 过滤。

返回的 `detail.open` 表示宿主实际打开；`detail.ready` 表示沙箱脚本初始化完成；`detail.loading/error` 反映启动进度和错误，不能推断组件业务数据已加载。`detail.fullscreen` 反映包含小屏响应式布局的实际全屏，`fullscreenRequested` 是显式开关；`options` 为声明选项，`bounds` 为实际弹窗尺寸。先查询状态，再截图；日志和网络通过 `browser.events` 读取。直接打开详情不会执行组件自己的点击回调，真实入口需要另外验证。

## 5. 独立页面

除了卡片和详情，组件还可以在独立标签页中运行，像普通网站一样使用地址栏、刷新、前进后退和收藏。每个自定义组件首次保存时生成唯一 ID，桌面实例与独立页共用同一个身份。

### 打开独立页

- 卡片详情右上角的「在标签页打开」按钮由宿主提供，任何组件都能使用。
- 脚本在点击事件里调用 `GM_openPage(route?)`，直接在真实浏览器标签页打开组件；在独立页内再次调用会切换路由，不会重复开标签页。
- 独立页地址形如 `plugin.html?i=<实例ID>#/p/<组件ID>/<route>`；实例 ID 用于同一组件有多个桌面副本时读取各自的存储。

### 路由

- 组件不用自己写地址栏。路由是短字符串（最多 200 个字符，不能包含控制字符），空字符串表示首页。
- `GM_setRoute(route)` 写入浏览器历史并通知监听者；`GM_onRouteChange(callback)` 注册监听；`GM_info.route` 读取当前路由。
- 宿主负责同步地址栏，因此刷新、浏览器前进后退和收藏都能工作。
- `GM_openPage(route)` 在独立页内与 `GM_setRoute(route)` 等效；在卡片里调用会打开新标签页并带上该路由。
- 编辑器预览不会真的打开标签页；`GM_onRouteChange` 仍可用于验证界面切换。

### 数据

独立页与卡片共用同一个组件实例的 `GM_storage` / `GM_cloudStorage`（按实例 ID），但两者的内存状态不共享。需要跨卡片、独立页和刷新保留的数据必须显式保存。

## 6. 天气组件示例

### 使用内置 Vue 3

以下脚本使用两座城市的**演示天气数据**：卡片摘要 → 点击详情 → 切换城市 → 返回卡片。头部声明加载内置 Vue 3；选择的城市通过 `GM_cloudStorage` 保存，登录时打开页面读取云端并立即写回修改，未登录时保存在本地，预览时使用临时副本。

示例使用百分比填充、flex 自动换行和同时参考容器宽高的字号，不设置卡片像素尺寸或布局断点。卡片显示核心摘要，辅助指标和预报放在详情；用户调整宽高时 CSS 自动重新排版。

```javascript
// ==UserScript==
// @name 天气示例
// @description 卡片显示天气摘要，点击查看详情和切换城市
// @version 1.0.0
// @require vue3
// ==/UserScript==

const { createApp, ref, computed, onMounted } = Vue;

GM_addStyle(`
  #root { width:100%; height:100%; min-width:0; min-height:0; box-sizing:border-box;
    overflow:hidden; color:#183153; background:#edf5ff;
    container:weather / size; }
  .weather { width:100%; height:100%; min-width:0; min-height:0; overflow:auto; }
  .weather button { font:inherit; cursor:pointer; }
  .weather button:focus-visible { outline:2px solid #245b9e; outline-offset:-3px; }
  .weather .card { width:100%; height:100%; display:flex; flex-direction:column;
    align-items:center; justify-content:safe center; gap:.4em; padding:.6em; box-sizing:border-box;
    border:0; background:transparent; color:inherit; overflow:auto;
    font-size:clamp(12px, min(4cqw, 6cqh), 16px); line-height:1.3; }
  .weather .card > * { max-width:100%; min-width:0; flex-shrink:0; }
  .weather .summary { width:100%; display:flex; flex-wrap:wrap; align-items:center;
    justify-content:center; gap:.5em; }
  .weather .location { flex:1 1 7em; min-width:0; max-width:100%;
    display:flex; flex-direction:column; gap:.3em; overflow-wrap:anywhere; }
  .weather .city { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .weather .temperature { max-width:100%; overflow-wrap:anywhere;
    font-size:clamp(24px, min(14cqw, 22cqh), 48px); line-height:1.1; }
  .weather .hint, .weather .error { overflow-wrap:anywhere; }
  .weather .detail { padding:20px; }
  .weather .cities, .weather .metrics { display:flex; flex-wrap:wrap; gap:12px; }
  .weather .metrics div { padding:12px; background:#fff; border-radius:12px; }
  .weather table { width:100%; border-collapse:collapse; }
  .weather th, .weather td { padding:10px 4px; text-align:left; }
  .weather .error { color:#a52727; }
`);

// 示例数据仅用于展示交互；接入真实接口后替换此数据来源。
const samples = {
  杭州: { temp:26, condition:'多云', humidity:65, wind:'东风 2 级',
    days:[{ day:'今天', low:22, high:28 }, { day:'明天', low:23, high:29 }] },
  北京: { temp:21, condition:'晴', humidity:38, wind:'北风 3 级',
    days:[{ day:'今天', low:14, high:23 }, { day:'明天', low:15, high:24 }] },
};

const app = createApp({
  setup() {
    const city = ref('杭州');
    const weather = computed(() => samples[city.value]);
    const view = ref(GM_info.view);
    const error = ref('');
    const busy = ref(true);

    // 先显示界面，再读取设置；宿主根据登录状态选择云端或本地。
    onMounted(async () => {
      try {
        const saved = await GM_cloudStorage.getItem('weather.city');
        if (typeof saved === 'string' && Object.hasOwn(samples, saved)) city.value = saved;
      } catch (reason) {
        error.value = '读取城市失败：' + (reason instanceof Error ? reason.message : '请重试');
      } finally {
        busy.value = false;
      }
    });

    // 详情是新沙箱，直接按初始 GM_info.view 渲染；关闭时由宿主销毁。

    async function changeView(target) {
      error.value = '';
      try {
        if (target === 'detail') await GM_openDetail();
        else await GM_closeDetail();
      } catch (reason) {
        error.value = reason instanceof Error ? reason.message : '视图切换失败';
      }
    }

    async function changeCity(nextCity) {
      if (busy.value) return;
      busy.value = true;
      error.value = '';
      try {
        await GM_cloudStorage.setItem('weather.city', nextCity);
        city.value = nextCity;
      } catch (reason) {
        error.value = reason instanceof Error ? reason.message : '城市保存失败';
      } finally {
        busy.value = false;
      }
    }
    return { city, weather, view, error, busy, changeCity, changeView };
  },
  template: `
    <section class="weather">
      <button v-if="view === 'card'" type="button" class="card"
        aria-label="查看天气详情" @click="changeView('detail')">
        <span class="summary">
          <strong class="temperature">{{ weather.temp }}°C</strong>
          <span class="location">
            <span class="city" :title="city">{{ city }}</span>
            <span>{{ weather.condition }}</span>
          </span>
        </span>
        <small class="hint">演示数据 · 点击查看详情</small>
        <small v-if="busy" class="hint" role="status">正在处理城市设置…</small>
        <small v-if="error" class="error" role="alert">{{ error }}</small>
      </button>
      <article v-else class="detail">
        <h2>{{ city }}天气</h2>
        <p>演示数据，不代表实时天气。</p>
        <div class="cities" aria-label="切换城市">
          <button type="button" :disabled="busy" :aria-pressed="city === '杭州'" @click="changeCity('杭州')">杭州</button>
          <button type="button" :disabled="busy" :aria-pressed="city === '北京'" @click="changeCity('北京')">北京</button>
        </div>
        <p class="temperature">{{ weather.temp }}°C · {{ weather.condition }}</p>
        <div class="metrics">
          <div>湿度 {{ weather.humidity }}%</div>
          <div>{{ weather.wind }}</div>
        </div>
        <h3>未来天气</h3>
        <table>
          <thead><tr><th>日期</th><th>最低温</th><th>最高温</th></tr></thead>
          <tbody><tr v-for="day in weather.days" :key="day.day">
            <td>{{ day.day }}</td><td>{{ day.low }}°C</td><td>{{ day.high }}°C</td>
          </tr></tbody>
        </table>
        <p v-if="busy" role="status">正在处理城市设置…</p>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <button type="button" @click="changeView('card')">返回卡片</button>
      </article>
    </section>
  `,
});

// 将 Vue 捕获的渲染与生命周期异常交给组件错误提示。
app.config.errorHandler = (error) => { setTimeout(() => { throw error; }, 0); };
app.mount(root);
// 宿主停止、关闭详情或重新运行脚本时卸载当前沙箱的应用。
GM_onDispose(() => app.unmount());
```

接入真实天气时，各沙箱在初始化时创建 `GM_poll` 任务，用 `load` 调用 `GM_fetch`，在 `onData` 中更新自身响应式状态；使用稳定的任务 key 与缓存，避免在每次渲染时请求。卡片与详情不共享内存，详情关闭时其任务随实例清理。应用卸载时调用任务的 `stop()`。此演示仅在实例初始化时读取保存的城市，关闭详情不会自动更新原卡片的城市状态。

### 纯 JavaScript

[查看完整的纯 JavaScript 天气示例](examples/weather-plain.js)，复制文件全部内容即可放入组件编辑器。示例不声明 `@require vue3`，不加载任何外部库，通过原生 DOM、`textContent` 和事件监听更新界面。

该示例同样包含 2×2 起的宽高自适应、卡片与详情布局、城市选择、异步 `GM_cloudStorage` 读写，以及加载和失败提示；未登录时自动使用本地存储。天气数据明确标为演示数据；卡片与详情分别执行脚本并读取保存的设置，实例之间不共享内存状态。

需要真实接口与定时刷新时，参考 [GM_poll 天气示例](examples/weather-polling.js)，将 onData 中的数据交给当前脚本的渲染函数即可。

## 本地 AI 调试

打开自定义组件窗口即自动等待本地调试服务，无需开关。复制 AI 提示词给 IDE，AI 根据环境选择 HTTP（Node.js 零依赖）或 WebSocket（Node.js + ws），自行启动临时进程，推送源码并读取预览日志。调试已连接时关闭窗口只最小化到屏幕右下角，AI 可继续同步源码并运行预览，点击迷你窗恢复完整窗口；AI 结束或断开时，有改动的草稿会自动保存一次，避免忘记点保存而丢失编辑；未连接时关闭即断开。最终通过界面添加或保存。详见 [本地调试协议](https://xtab.ycwlsoft.com/dev/xtab-debug.md)。
