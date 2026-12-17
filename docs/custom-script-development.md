# xTab 脚本组件开发文档

更新于 2026-12-16。首次使用请先看[使用指南与界面截图](user-guide.md)，在线 API 文档见[组件开发文档](https://xtab.ycwlsoft.com/site/widget-doc.html)。

> **配置与数据分离**：新闻、天气及所有后续组件统一执行：配置归统一配置接口与唯一本地配置文档，数据走独立业务接口；禁止用 `cloudstrong` 缓存业务数据或整个接口响应。数据接口可以附带组件配置，但两者必须分区，附带配置由宿主配置层处理，不另建权威副本、不回滚本地修改；具体响应字段以对应后端契约为准。

> **强制存储契约（2026-12-17）**：当前 SDK 已提供 `cloudstrong` 配置入口和独立 `GM_notes` 正文入口。组件只关注自身本地配置读写；获取、更新和发送行为完全由宿主负责，不对外公开时序或内部机制。所有组件必须遵守[组件配置存储强制契约](component-configuration-contract.md)。正式 1.x.x 前不承诺旧版宿主兼容，组件与当前 SDK 配套交付，不提供旧存储别名或配置回退。

![当前组件编辑器](../site/assets/images/xtab-script.webp)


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
| `cloudstrong.*` | 本组件配置入口，归入唯一配置文档，方法同桌面沙箱 |
| `GM_storage.*` | 与配置隔离的本地业务数据存储，按插件隔离 |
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
| `GM_info` | 只读运行信息：`name`、`description`、`preview`、`view`、`route`、`data`、`detailData`、`size`、`theme`；桌面布局就绪时还提供 `viewport`、`cardBounds`、`cardRadius` |
| `GM_addStyle(css)` | 添加 CSS，返回可自行删除的 `<style>` 元素 |
| `GM_openDetail(options?, data?)` | 打开详情，返回 `Promise<void>`；支持尺寸、位置、外观、标题栏、遮罩、拖拽、缩放、关闭方式和焦点等配置，详见下方「详情参数与模板」的配置表；可选 `data` 为普通 JSON，详情中通过 `GM_info.detailData` 读取，不写入存储（也兼容写在 `options.data`） |
| `GM_setDetailOptions(options)` | 局部更新已打开的详情；选项同上，仅修改明确传入字段，未打开时拒绝 Promise |
| `GM_closeDetail(data?)` | 关闭详情并回到卡片，返回 `Promise<void>`；可选 `data` 随关闭回传给卡片，不写入存储 |
| `GM_setDetailData(data)` | 仅详情视图可用；设置关闭详情时回传给卡片的数据，Esc、点击遮罩与宿主关闭按钮也会携带；返回 `Promise<void>` |
| `GM_onDetailClose(callback)` | 仅卡片视图可用；详情关闭后调用 `callback(data)`，接收 `GM_closeDetail(data)` 或 `GM_setDetailData(data)` 回传的值（没有则为 `null`）；返回取消监听函数 |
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
| `GM_createMedia(options)` | 由非沙箱宿主代理播放 MP4 / HLS(m3u8)，返回 `Promise<媒体句柄>`；参数与句柄方法见下方「宿主媒体播放」 |
| `GM_renderPage(url, options?)` | 扩展端在宿主页隐藏框架中等待 JS 渲染后按脚本规则只读提取数据，默认不创建标签页或窗口，返回 `Promise<{url,title,mode,data}>`；参数见下方「宿主页面渲染」 |
| `GM_readFile(path, options?)` | 按相对路径读取插件包资源；`options.mode` 为 `dataurl`（默认）、`text`、`base64`，返回 `Promise<string>` |

`GM_user()` 的 `avatar` 是可直接用于 `img src` 的图片地址；`id`、`name`、`avatar` 只用于展示身份和判断是否登录，不是鉴权凭据。登录或切换账号后桌面组件会重新运行，重新读取即可；需要保护的数据请使用自己的后端鉴权。

`GM_info.view` 表示当前沙箱的视图：卡片为 `'card'`，新建详情沙箱为 `'detail'`，独立页为 `'page'`。各实例直接按这个值初始化布局；打开详情不会把原卡片实例切换成详情，不应依赖 `GM_onViewChange` 创建详情界面。`GM_info.route` 是当前独立页路由，卡片和详情中为空字符串。`GM_info.preview` 表示是否处于编辑器预览。`GM_info.data` 是初始业务数据副本，修改它不会自动保存。`GM_info.detailData` 是打开详情时通过 `GM_openDetail(options, data)` 传入的数据副本；未传或卡片视图为 `null`，修改它不会回传或保存。

每个沙箱在 root 就绪、声明的内置库加载完成后执行一次脚本。卡片与详情使用独立沙箱；关闭详情会清理并销毁详情实例，卡片继续运行。重新运行源码、停用或删除组件、结束预览时，也会清理对应实例。调整详情尺寸不会重建实例。GM_onDispose 清理回调按注册顺序各执行一次，同步完成，不等待异步保存；单个回调抛错不影响其他清理。宿主自动释放该实例的 GM 监听与调度任务。浏览器强制关闭或崩溃时不保证回调执行，业务数据应在修改时保存。

需要在关闭详情前确认本地保存的组件，可在详情注册 `GM_onBeforeDetailClose(async () => { await savePendingSettings(); })`。右上角关闭、Esc、点击弹窗外部、`GM_closeDetail()` 和 AI `widget.detail.close` 都会等待该回调，期间存储 RPC 仍可使用；重复关闭合并为同一次请求。保存失败或 15 秒超时保留窗口并提供重试，AI 调用收到错误。无修改时应直接返回，避免重复写入。不要在关闭前回调里再次调用 `GM_closeDetail()`，以免相互等待。此机制不控制配置上传，也不拦截组件被强制停止、源码热更新、页面刷新、浏览器关闭或崩溃；需要覆盖这些场景的数据仍应在编辑时保存。

`size` 使用“行x列”格式，例如 `1x1`、`2x4`；`theme` 为 `light` 或 `dark`。浮动矩形与 `cardBounds` 使用视口 CSS 像素，`viewport` 包含 `width`、`height`。浮动内容应挂载到沙箱 `document.body`（Vue 可用 Teleport），使用固定定位；宿主自动将 `root` 放在原卡片位置，只让卡片和声明矩形接收鼠标事件。详情中浮窗应自行隐藏。不要搬动或另建 iframe。

### 宿主媒体播放

组件沙箱是不透明来源，浏览器会拒绝其中的 `<video>` 加载媒体；需要播放 MP4 或 HLS（m3u8）时，用 `GM_createMedia(options)` 交给非沙箱宿主页面创建真实播放器。宿主把视频层叠在组件给出的矩形位置，组件仍然无法读取宿主 DOM 或扩展 API，也不受沙箱媒体限制影响。

```javascript
const media = await GM_createMedia({
  url: 'https://example.com/video/index.m3u8',
  rect: { x: 12, y: 60, width: 640, height: 360 }, // 相对沙箱视口的 CSS 像素，通常取占位元素 getBoundingClientRect()
  type: 'auto', // 'auto' | 'hls' | 'video'，auto 按 .m3u8 扩展名判断
  title: '片名',
  controls: true,
  autoplay: true,
  muted: false,
  loop: false,
  volume: 0.8,
  radius: 8,
});
media.on('error', (data) => {
  // data.message / data.code，例如线路不可用
});
// 窗口或布局变化时同步占位区域；关闭页面或切换影片时释放
await media.setRect(placeholder.getBoundingClientRect());
await media.close();
```

- `options.url` 必填，仅支持 HTTP/HTTPS；`options.rect` 必填，必须包含有限的 `x`、`y`、`width`、`height`，宽高大于 0。坐标相对当前沙箱视口（`getBoundingClientRect()` 的结果即可），宿主会自动映射到卡片、详情弹窗和独立页中的对应区域。
- 可选参数：`type`、`title`、`controls`（默认 `true`）、`autoplay`（默认 `false`）、`muted`（默认 `false`）、`loop`（默认 `false`）、`volume`（0–1）、`radius`（0–64 像素）。宿主使用浏览器原生 `<video controls>` 控件；播放器显示在组件内容上层，会跟随卡片拖动、详情缩放/全屏与独立页滚动。
- 句柄方法（除 `on` 外均返回 `Promise<void>`，失败时拒绝）：`setRect(rect)`、`setVisible(boolean)`、`setInteractive(boolean)`、`play()`、`pause()`、`seek(seconds)`、`setMuted(boolean)`、`setVolume(0–1)`、`load(url, options?)`、`state()`、`close()`；`state()` 返回 `{paused,currentTime,duration,muted,volume,readyState,ended,visible,error}`。`setInteractive(false)` 可在组件层拖动分隔条等操作期间临时关闭视频层鼠标事件让指针穿透到组件，结束后恢复。
- `media.on(event, callback)` 返回取消监听函数；事件支持 `loadedmetadata`、`play`、`playing`、`pause`、`ended`、`waiting`、`canplay`、`volumechange`、`error`。`error` 的 `data` 包含 `{code,message}`。
- 同一运行实例最多同时保留 4 个媒体句柄；脚本停止、详情关闭、重新运行或组件卸载时宿主自动销毁。`close()` 后该句柄的其他操作会以 `AbortError` 拒绝。
- HLS 使用随扩展打包的 hls.js 在宿主页面播放；MP4 使用宿主 `<video src>` 直接播放。网页版没有扩展权限时，媒体请求遵循目标站点的跨域（CORS）限制。
- `autoplay: true` 仍可能被浏览器自动播放策略拦截（例如非静音需要用户先点击），失败不会报错，原生控件仍可手动播放。宿主页面监听媒体源的安全限制与组件内部沙箱无关；不要把 `GM_createMedia` 当成可绕过 `GM_fetch` 政策读取任意私有数据的手段。

### 宿主页面渲染

需要读取由 JavaScript 渲染、但又不想在界面中打开目标页面的数据时，使用 `GM_renderPage(url, options?)`。默认 `mode: 'hidden'`：在宿主扩展页中放置一个屏幕外、不可见且无交互的隐藏 iframe 加载目标页，等待页面 JS 渲染完成后由宿主通过 `chrome.scripting` 在隔离世界只读提取节点文本或属性；不会创建标签页、窗口或抢焦点，结束后立即移除隐藏框架。脚本拿不到整页 DOM、页面脚本变量、Cookie 或扩展 API，也不能执行自定义提取代码。

```javascript
const result = await GM_renderPage('https://top.baidu.com/board?tab=realtime', {
  mode: 'hidden', // 默认隐藏框架；可选 'tab' 后台标签页、'window' 最小化窗口（兼容不支持嵌入的站点）
  waitFor: '[data-rank-list]', // 可选：等到任一选择器匹配再提取
  timeout: 15000, // 1000–30000 毫秒，默认 15000
  delay: 0, // 0–5000 毫秒，就绪后额外等待，默认 0
  extract: {
    items: {
      selector: '[data-rank-list] > div',
      limit: 20,
      fields: {
        title: { selector: '[data-rank-title-text]' },
        url: { selector: '[data-rank-body]', mode: 'attr', attr: 'href' },
        desc: { selector: '[data-rank-desc]' },
      },
    },
  },
});
// result 为 { url, title, mode, data }，其中 data.items 是 [{ title, url, desc }, ...]
```

- `options.extract` 必填，最多 16 个顶层字段；字段名使用字母、数字、下划线或 `$`，不能使用 `__proto__` 等保留键。
- 单值规则：`{ selector, mode?: 'text'|'attr'|'html', attr?, all?: boolean, limit?: number }`。`text`（默认）折叠空白并截断到 1000 字符；`attr` 必须提供 `attr`（如 `href`、`src`、`data-*`，不能读取事件属性），截断到 2000 字符；`html` 返回 `innerHTML` 并截断到 5000 字符。`all: true` 返回数组，`limit` 为 1–50，默认 20；未匹配返回 `null`。
- 列表/单对象规则：`{ selector, fields: { ... }, all?: boolean, limit?: number }`。`fields` 最多 16 项，每项为上述单值规则（只允许一层嵌套）；`all` 默认 `true` 返回数组，传 `false` 时返回首项对象或 `null`。
- `waitFor` 可为字符串或最多 8 个选择器的数组，命中任一即视为就绪；未填写时等待页面 `load` 完成。就绪后默认再等待约 100–300 毫秒让首轮异步渲染完成，可用 `delay` 追加等待。超时、取消、页面关闭或提取失败均拒绝 Promise；失败时保留组件已有数据并显示原因。
- `mode: 'hidden'` 是默认的无感方案：隐藏 iframe 使用 `sandbox="allow-scripts allow-same-origin allow-forms"`（禁止弹窗、顶层跳转和模态框），不改变标签栏、任务栏或当前焦点；扩展页 `manifest` 的 `frame-src` 放行 `http:`/`https:` 仅用于该隐藏框架，未新增权限项。宿主页切换/卸载、账号切换、组件停止或取消时都会移除隐藏框架并中止等待。
- 目标站点如设置 `X-Frame-Options` 或 CSP `frame-ancestors` 禁止嵌入，隐藏框架会加载失败，等待超时后返回明确错误；确有需要的站点可显式传 `mode: 'tab'`（后台非激活标签页）或 `mode: 'window'`（最小化非聚焦 popup 窗口）兼容，但两者可能短暂出现在标签栏/任务栏，非默认。
- 可通过 `options.signal`（AbortSignal）主动取消；组件停止、源码热更新、详情关闭或页面卸载时宿主也会中止请求并关闭/移除临时页面。
- **网页版没有扩展权限，调用会拒绝；编辑器预览也不执行页面渲染。**
- 只读取公开页面 DOM，不携带 xTab 账号令牌，不绕过登录、验证码或付费墙；目标页要求登录或风控拦截时按超时/提取为空失败处理。最多同时执行 4 个渲染请求，单个结果序列化后不超过约 1 MB。
- 目标页面仍会正常加载它自己的脚本和资源；需要登录态或高风控站点可能无法稳定获取预期内容，应在界面中显示真实失败原因，不要用模拟数据冒充实时数据。隐藏框架中的第三方页面脚本仍会在用户本地运行，建议只对信任的公开页面使用。

#### 用 GM_renderPage 编写无感页面采集（爬虫）组件

`GM_renderPage` 是 xTab 官方推荐的页面采集方式：**目标页面的 JS 在用户浏览器本地真实执行，采集过程不经过自有服务端，不打开可见标签页或窗口**。适用于新闻/热榜/价格/榜单等公开页面；直接 `GM_fetch` HTML 拿不到数据、目标页又由前端框架渲染时，优先考虑它。

**推荐工作流**

1. 在浏览器打开目标页面，用开发者工具确认数据节点的稳定选择器：入口容器、列表项、标题、链接、图片、价格等，尽量选语义化的 `data-*` 或稳定类名，避免带哈希的样式类。
2. 先用最小 `extract` 规则验证：`selector` 写列表项，`fields` 写每个字段的选择器；文本框用默认 `mode: 'text'`，链接和图片用 `mode: 'attr'` 加 `attr: 'href' | 'src'`。只有需要保留内部标签时才用 `mode: 'html'`，并自行清理。
3. 用 `waitFor` 等待关键节点出现，而不是固定睡几秒；页面有懒加载或二次请求时，适当增加 `delay`（0–5000 毫秒）或把 `waitFor` 换成最终列表节点。
4. 把采集逻辑放进 `GM_poll.load({ signal })`，设置合理的 `interval`（如 5–30 分钟）与 `retryInterval`，`onData` 更新界面，`onError` 保留上次数据并展示原因，弹出「刷新」按钮调用 `task.refresh({ force: true })`。
5. 采集结果先归一化（去空白、过滤空标题、限制数量、校验 URL 为 http/https），再交给界面渲染；外部文本用 `textContent` / Vue 插值，禁止直接 `innerHTML`。
6. 组件停止或卸载时调用 `task.stop()`，并把 `signal` 透传给 `GM_renderPage`；宿主会在停止、切换、卸载时销毁隐藏框架。

**完整示例与模板**

- 纯 JavaScript 最小示例：[render-page-crawler.js](examples/render-page-crawler.js)（百度热搜，含 `GM_poll` 缓存、手动刷新、失败保留旧数据和 `GM_onDispose` 清理）。
- 完整卡片 + 详情 Vue 模板：[render-crawler.js](https://xtab.ycwlsoft.com/dev/templates/render-crawler.js)（本仓库文件 `public/dev/templates/render-crawler.js`，可直接复制到组件编辑器）。

**翻页、搜索与动态地址**

- 搜索词、页码等作为 `url` 的查询参数传入，每次 `load` 使用新参数调用 `GM_renderPage`；同一 `GM_poll` 任务只缓存当前参数结果，切换条件时使用新的 `key` 或先 `stop` 再注册。
- 多页翻页建议按顺序采集并在每次请求间稍作延迟，或在用户点击「加载更多」时再调用，不要在卡片初始化时批量抓取几十页。
- 详情字段与列表分两次 `GM_renderPage` 提取时，先确认详情页是否可被嵌入；禁止嵌入的站点再显式使用 `mode: 'tab' | 'window'` 兼容（会短暂出现在标签栏/任务栏，不是默认方案）。

**常见问题与边界**

| 现象 | 原因 / 处理 |
| --- | --- |
| 超时且提示可能禁止被嵌入 | 站点返回 `X-Frame-Options` 或 CSP `frame-ancestors`；确认目标允许被 iframe 嵌入，或显式改用 `tab`/`window` 载体兼容 |
| `waitFor` 一直不命中 | 选择器写错、页面需要滚动/点击才加载、页面要求登录或被验证码拦截；先在隐藏模式下用简单规则（如 `title`）验证页面可加载 |
| 提取结果为空 | `selector` 选到容器但 `fields` 不匹配，或字段名无效；用 `all: true` 与 `limit` 控制数组输出，检查 URL 参数是否带了地区/排序等差异 |
| 图片在卡片中不显示 | 目标图片 CDN 有 Referer 防盗链；渲染 `<img>` 时加 `referrerpolicy="no-referrer"`，或将图片地址交给宿主下载/后端代理 |
| 采集结果不稳定 | 目标站点改版或 A/B 测试；避免只依赖易变的哈希类名，可同时匹配多个候选选择器并做好空数据提示 |
| 网页版报错 | 网页版没有扩展权限，`GM_renderPage` 不可用；组件应在扩展中运行 |

- 合规与礼仪：只采集公开页面数据，不绕过登录、验证码、付费墙或访问频率限制；遵守目标站点条款与 robots 规则，设置较长的 `GM_poll` 间隔，不采集个人隐私或需要账号权限的数据，不把采集内容上传到非必要服务端。
- 缓存与上架：`GM_renderPage` 不新增 manifest 权限项，仅使用既有的 `scripting` / `webNavigation` / `<all_urls>` 与扩展页 `frame-src`；外部地址清单记录在 `docs/external-requests.md`，审核时说明按用户组件脚本声明的地址在本地隐藏框架中加载并只读提取。
- 编辑器预览不执行页面渲染；在桌面或独立页中验证真实采集结果。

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

**强制要求：组件需要云存储的配置只使用 `cloudstrong`。** 组件只负责自身本地配置读写；如何获取、更新和发送到服务端均为宿主黑盒行为，不提供相关控制接口或时序承诺。备忘录偏好属于配置，正文与条目等业务数据使用独立接口，不混入配置文档。

当前 SDK 的配置方法如下。卡片、详情和独立页中的同一组件实例访问相同配置区域；网页插件也通过 `cloudstrong` 保存自身配置。

| 本地方法 | 返回值与行为 |
| --- | --- |
| `cloudstrong.getItem(key)` | `Promise<JSONValue>`；读取本地配置副本，缺失返回 null |
| `cloudstrong.setItem(key, value)` | `Promise<void>`；成功仅表示本地保存成功，不表示云端已同步 |
| `cloudstrong.removeItem(key)` | `Promise<void>`；删除本组件配置键，键不存在时无操作 |
| `cloudstrong.keys()` | `Promise<string[]>`；列出本组件配置键，不保证顺序 |
| `cloudstrong.onChange(callback)` | 同步返回取消监听函数；回调接收 `{ key, remote }`，用于重新读取本地配置 |

键使用字符串，值使用普通 JSON：null、布尔、有限数字、字符串、数组或普通对象，不包含函数、循环引用、BigInt 或 Vue 响应式代理。不同组件实例的数据相互隔离，改名不改变数据归属。组件只能访问自身数据，不能直接替换整份配置或访问其它组件的区域。

组件不判断登录、联网或同步状态。读取结果修改后须显式保存；编辑器预览只操作临时副本。备忘录正文等业务数据必须使用独立数据接口，不通过配置入口保存，也不按天气等网络缓存的过期规则删除。

`onChange` 注册时不立即回调。先注册监听再读取初值；收到所需 key 或 key=null 时重新读取本地，避免旧异步结果覆盖新编辑。`remote` 区分本次运行自身写入与外部本地变化，不能用来判断是否已同步云端。回调只更新界面，不无条件写回同一键；取消函数可重复调用。通知不是操作日志或逐条同步确认。

同一键后写覆盖，不自动合并；参数、读取、保存等失败均拒绝 Promise，使用 try/catch 处理并保留原数据，不能把读取失败当作空配置覆盖。需要区分已保存的 null 和缺失键时，可用 keys() 检查。

`GM_storage` 提供同名的五个方法，仅用于与配置隔离的本地业务数据，例如搜索关键词历史；它不承担配置存储。网络结果优先使用 `GM_poll` 的独立缓存。`GM_cloudStorage` 不作为配置开发接口，也不是 `cloudstrong` 的别名；不提供旧版宿主兼容或自动回退承诺。

#### 备忘录独立正文：GM_notes

`GM_notes` 已实现独立正文持久化，提供 `getItem`、`setItem`、`removeItem`、`keys`、`onChange`。唯一业务键为 `notes:v1`，读取返回 `{ version: 1, notes: [...] }`；没有条目时为 `{ version: 1, notes: [] }`。每条笔记的 `id`、`title`、`content` 必须是字符串，可携带创建与修改时间。正文按组件实例隔离，编辑偏好仍通过 `cloudstrong` 保存。

```js
// 在 async 业务函数中读取；失败交给界面提示，不执行空文档初始化。
const document = await GM_notes.getItem('notes:v1');
// 仅由用户明确编辑后的保存操作调用，并在调用处处理保存错误。
async function saveEditedNotes(notes) {
  await GM_notes.setItem('notes:v1', { version: 1, notes });
}
```

`GM_notes.removeItem('notes:v1')` 清空当前实例正文，`keys()` 返回 `['notes:v1']`；不要把删除作为初始化步骤。变化监听接收 `{ key, remote }` 并返回取消函数，用于重新读取正文；读取失败不能保存空列表，迟到读取不能覆盖未保存草稿。预览使用临时数据副本，不修改正式笔记。此入口不存放天气、新闻响应或其它组件的通用缓存。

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

设置与网络响应分开保存：每个组件把自己的 `cacheTtlMs` 偏好通过 `cloudstrong` 读取并校验后传给 `GM_poll.interval`。不同组件、同一组件的不同查询可使用不同有效期；成功时间加有效期决定何时过期，重开页面不重新计时。天气、新闻响应仅保存在 GM_poll 本地缓存，不进入统一配置；无缓存获取一次，有效期内不请求，到期先显示旧数据再刷新。上述规则仅针对业务数据，不是配置发送规则。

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

编辑器预览支持卡片、详情、Vue、网络和在线库，`cloudstrong`、`GM_notes` 与 `GM_storage` 操作各自隔离的临时副本，`GM_openURL` 不打开网页。预览中的网络请求会真实发送，调试写接口时使用测试数据。同步操作使用 `try/catch`，异步操作使用 `await` 与 `try/catch`，失败信息应在界面可见。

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

详情是覆盖桌面的弹层，不局限于卡片矩形，也不受卡片格数约束。宿主提供遮罩和响应式尺寸；窄屏（≤720px）自动全屏显示。**默认不显示宿主标题栏**（`header` 默认 `false`），组件应在详情视图自行提供返回/关闭入口（例如调用 `GM_closeDetail()`）；如需宿主标题栏（含 `@name` 标题、全屏与关闭按钮），显式传入 `header:true`。脚本按详情容器的实际宽高显示正文，无需自行实现桌面级遮罩或固定像素尺寸。

1. 用户点击卡片，脚本调用 `GM_openDetail(options?, data?)`；宿主创建独立详情沙箱，以 `GM_info.view === 'detail'` 执行同一源码。原卡片保留 `'card'` 视图，打开期间宿主暂停其轮询，关闭后恢复。可选的 `data` 只在内存中交给详情，详情初始化时通过 `GM_info.detailData` 读取。
2. 脚本根据视图显示详情布局，例如城市切换、当前天气指标、逐小时与未来几天预报。长内容在详情正文内滚动，小屏幕自动换行。
3. 用户按 Esc、点击遮罩，或脚本调用 `GM_closeDetail(data?)` 后，视图回到 `'card'`；只有显式 `header:true` 时才显示宿主标题栏关闭按钮。宿主管理弹层焦点，关闭后恢复到触发控件；有内层弹窗时 Esc 先关闭最上层。关闭详情时可将可选 `data` 或详情通过 `GM_setDetailData(data)` 更新的数据回传给卡片，卡片在 `GM_onDetailClose(callback)` 中接收。
4. 卡片与详情不共享 JavaScript 变量。临时数据可在 `GM_openDetail(options, data)` 中传入详情并从 `GM_info.detailData` 读取；详情通过 `GM_closeDetail(data)` 或 `GM_setDetailData(data)` 回传，卡片注册 `GM_onDetailClose(callback)` 接收。数据只在内存中传递，不写入存储。需要刷新后保留的用户设置通过 `cloudstrong` 保存；各实例按配置通知重新读取，不能用旧临时快照回滚当前设置。

`GM_openDetail()` 在宿主弹窗打开后完成 Promise，不保证详情脚本、网络数据或图片已加载。`GM_closeDetail()` 销毁详情并恢复卡片。使用 `GM_info.view` 初始化界面，不依赖卡片收到详情视图通知。重复打开已打开的详情不会重建实例，只合并本次明确传入的选项；关闭后再次打开使用该次参数与默认值。视图监听需在应用卸载时取消，不要依赖关闭页面时保存数据。`GM_openDetail(options, data)` 的 `data` 只有新一次打开带入；重复打开已打开的详情不会替换，关闭后再打开使用新的 `data`。详情正常关闭完成后卡片才收到 `GM_onDetailClose` 回调，回调在卡片销毁或重新加载后自动取消。

### 详情参数与模板

```javascript
// 打开即铺满标签页，隐藏宿主标题，保留还原后的窗口尺寸。
// header 默认 false（不显示宿主标题栏）；需要宿主标题栏时显式传 header:true。
await GM_openDetail({ fullscreen: true, width: '90%', height: '88%', resizable: true, radius: 16 });
// 局部更新保留未传字段；显式传 header:true 才显示宿主标题栏。
await GM_setDetailOptions({ fullscreen: false });
await GM_closeDetail();
```

上述 await 写在 async 函数中。`fullscreen` 默认 false，表示标签页内最大化，不调用浏览器 F11；小屏仍自动铺满。`header` 默认 false，不显示宿主标题栏（仅保留遮罩与正文区域），组件应自行提供关闭/返回入口；传 `header:true` 时显示宿主标题栏（标题、全屏、关闭按钮）。数字超出支持范围时夹紧；类型错误、未知字段或非法枚举/颜色拒绝请求，整个更新不生效。`GM_setDetailFullscreen(boolean)` 继续可用。

```javascript
// 卡片：打开详情时把当前内容作为临时数据交给详情，不写入存储。
const cardData = { text: 'hello', result: '你好' };
const offClose = GM_onDetailClose((data) => {
  // 详情关闭后接收回传数据；没有回传时为 null。
  if (data && typeof data === 'object') applyCardData(data);
});
await GM_openDetail({ width: 720, height: 560 }, cardData);

// 详情沙箱：从 GM_info.detailData 读取卡片传入的数据。
const initial = GM_info.detailData || {};
// 关闭时显式回传；也可提前调用 GM_setDetailData(data)，Esc / 遮罩 / 宿主关闭按钮都会携带。
await GM_closeDetail({ ...initial, text: 'world' });
```

`GM_onDetailClose` 仅卡片视图可注册，返回取消监听函数；`GM_setDetailData` 仅详情视图可用，未打开详情时拒绝 Promise。`GM_openDetail` 的 `data` 也可写在 `options.data` 中。`data` 必须是可 JSON 序列化的普通数据，不支持函数、循环引用、`BigInt` 或 Vue 响应式代理（先转为普通数组/对象）。

**详情配置项一览**（均可在 `GM_openDetail(options)`、`GM_setDetailOptions(options)` 与 AI `widget.detail.open/update` 的 `options` 中使用；未传字段保留当前值，关闭重开恢复默认）：

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `width` / `height` | `960` / `760` | 百分比字符串（如 `'90%'`）或像素数字；宽度夹紧 240–1920、高度 160–1440；小屏保留 20px 安全间距 |
| `radius` | `18` | 圆角 0–40px |
| `fullscreen` | `false` | 打开即铺满标签页（非浏览器 F11），小屏仍自动全屏 |
| `header` | `false` | 是否显示宿主标题栏（含标题、按钮、拖拽区） |
| `title` | 组件 `@name` | 自定义标题，最多 80 字符且不能含控制字符 |
| `showOpenPage` / `showFullscreen` / `showClose` | `true` | 是否显示标题栏的「在标签页打开」「全屏」「关闭」按钮 |
| `frame` | `false` | 使用旧版内置组件边框、底色、投影与遮罩 |
| `mask` | `true` | 是否显示遮罩背景；`false` 时遮罩透明但仍可点击外部区域 |
| `maskBlur` | `true` | 遮罩是否启用背景模糊 |
| `maskColor` | 主题默认 | 遮罩颜色，支持 `#rgb/#rrggbb/#rrggbbaa`、`rgb()`、`rgba()`、`hsl()`、`hsla()` 或常见颜色名 |
| `background` / `color` | 主题默认 | 弹窗背景色 / 文字颜色，格式同 `maskColor` |
| `border` / `shadow` | `false` / `true` | 是否绘制弹窗边框 / 投影 |
| `padding` | `0` | 正文区域内边距 0–120px |
| `minWidth` / `minHeight` | `240` / `160` | 最小尺寸 120–1920 / 80–1440px，同时约束拖拽缩放 |
| `maxWidth` / `maxHeight` | 视口上限 | 最大尺寸 240–3840 / 120–3840px，不能小于对应 min |
| `resizable` | `false` | 显示右下角拖拽手柄，支持鼠标/触控与方向键（10px，Shift 50px） |
| `draggable` | `false` | 显示宿主标题栏时可拖动标题栏空白处移动弹窗，限制在视口内且不遮挡拖动按钮 |
| `align` | `'center'` | 垂直对齐：`'center'` / `'top'` / `'bottom'` |
| `offset` | `20` | `align` 为 `top` 或 `bottom` 时距视口边缘 0–2000px |
| `animation` | `true` | 打开时是否播放淡入缩放动画；`false` 立即显示，系统减少动效时始终关闭动画 |
| `closeOnBackdrop` / `closeOnEsc` | `true` | 点击遮罩 / 按 Esc 是否关闭详情；`false` 禁用对应方式，仍需保留关闭按钮或调用 `GM_closeDetail()` |
| `lockScroll` | `true` | 详情打开期间锁定页面滚动，关闭后恢复原值 |
| `restoreFocus` | `true` | 关闭后把焦点恢复到打开前的元素 |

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

独立页与卡片按实例 ID 访问相同的 `cloudstrong` 配置、`GM_notes` 正文和 `GM_storage` 本地业务数据，但内存状态不共享。需要跨视图和刷新保留的内容必须按其类别显式保存。卡片与详情之间的临时数据通过 `GM_openDetail(options, data)` / `GM_info.detailData` / `GM_closeDetail(data)` / `GM_setDetailData(data)` / `GM_onDetailClose(callback)` 传递，不写入存储，也不会在刷新后保留；临时快照不能覆盖当前配置。

## 6. 天气组件示例

### 使用内置 Vue 3

以下脚本使用两座城市的**演示天气数据**：卡片摘要 → 点击详情 → 切换城市 → 返回卡片。头部声明加载内置 Vue 3；选择的城市通过 `cloudstrong` 读取和保存配置，不判断登录或同步时机；演示天气留在内存，预览配置使用临时副本。

示例使用百分比填充、flex 自动换行和同时参考容器宽高的字号，不设置卡片像素尺寸或布局断点。卡片显示核心摘要，辅助指标和预报放在详情；用户调整宽高时 CSS 自动重新排版。

```javascript
// ==UserScript==
// @name 天气示例
// @description 卡片显示天气摘要，点击查看详情和切换城市
// @version 1.0.0
// @require vue3
// ==/UserScript==

const { createApp, ref, computed, onMounted, onBeforeUnmount } = Vue;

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
    let ready = false, alive = true, revision = 0;
    let stopPreferences = () => {};

    // 通知只回读配置；读取失败禁用保存，不用默认城市覆盖旧配置。
    async function readCity() {
      const reading = ++revision;
      try {
        const saved = await cloudstrong.getItem('weather.city');
        if (!alive || reading !== revision) return;
        if (typeof saved === 'string' && Object.hasOwn(samples, saved)) city.value = saved;
        ready = true;
      } catch (reason) {
        if (!alive || reading !== revision) return;
        ready = false;
        error.value = '读取城市失败：' + (reason instanceof Error ? reason.message : '请重试');
      } finally {
        if (alive && reading === revision) busy.value = false;
      }
    }
    onMounted(async () => {
      stopPreferences = cloudstrong.onChange(event => {
        if (event.key == null || event.key === 'weather.city') void readCity();
      });
      await readCity();
    });
    onBeforeUnmount(() => { alive = false; stopPreferences(); });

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
      if (busy.value || !ready || !Object.hasOwn(samples, nextCity)) return;
      ++revision;
      busy.value = true;
      error.value = '';
      try {
        await cloudstrong.setItem('weather.city', nextCity);
        if (alive) city.value = nextCity;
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

该示例包含 2×2 起的宽高自适应、卡片与详情布局、城市选择、异步 `cloudstrong` 配置读写与变化监听，以及加载和失败提示；读取失败不写回默认城市。天气数据明确标为演示数据；卡片与详情分别执行脚本，不共享内存状态。

需要真实接口与定时刷新时，参考 [GM_poll 天气示例](examples/weather-polling.js)，将 onData 中的数据交给当前脚本的渲染函数即可。

## 共享城市定位

桌面组件、详情页、独立组件页及已启用的网页插件可调用 `await GM_getLocation()`，返回 `{ status: 'ok', source: 'ip', city: { name, admin1?, country?, latitude, longitude, id?, countryCode?, timezone? } }`；不可用时返回 `{ status: 'unavailable', source: 'ip', city: null }`。这是城市级近似位置，不代表 GPS 精确位置，不返回原始 IP。

此 API 只读，不接收 IP、地址或 URL 参数，不触发组件自建定位请求。位置不可用时保留已有显示并允许用户手动选城。不要把结果写入 `cloudstrong` 或维护独立定位缓存；用户选项和手动城市才属于配置。自动预览返回不可用状态，不读取用户真实城市。

## 本地 AI 调试

打开自定义组件窗口即自动等待本地调试服务，无需开关。复制 AI 提示词给 IDE，AI 根据环境选择 HTTP（Node.js 零依赖）或 WebSocket（Node.js + ws），自行启动临时进程，推送源码并读取预览日志。调试已连接时关闭窗口只最小化到屏幕右下角，AI 可继续同步源码并运行预览，点击迷你窗恢复完整窗口；AI 结束或断开时，有改动的草稿会自动保存一次，避免忘记点保存而丢失编辑；未连接时关闭停止预览并保留草稿，同一页面的后续开发命令可恢复。草稿始终只存本机，普通保存不联网写云端；只有主动提交审核才一次上传源码与资源，审核中不能编辑或替换资源，需要修改先撤回。组件自动更新仅使用审核通过的已发布版本，与本机草稿隔离。详见 [本地调试协议](https://xtab.ycwlsoft.com/dev/xtab-debug.md)。


## AI 桥接与编辑器调试的区别

编辑器中的本地调试只负责当前组件源码与预览；「设置 → AI 连接」用于配对本机桥接，让 AI 操作指定 xTab 与浏览器。首次打开不会自动弹出连接引导，需要用户主动开启。接入以[AI 安装页](https://xtab.ycwlsoft.com/dev/xtab-ai.html)为准，按提示词中的 browserId 精确匹配；目标离线时停止，不回退到其他浏览器。客户端身份随正常请求更新，无需独立心跳。

首次组件运行包未就绪时只显示居中 loading 动画，不显示下载提示文字或重试按钮；下载完成后自动显示组件。下载失败沿用后台退避重试与恢复联网重试，卸载时清理重试任务和监听。含 @match 的组件在网页版仅可查看，需打开扩展新标签页并按使用指引检查用户脚本权限。
