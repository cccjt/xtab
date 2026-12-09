# xTab 脚本组件开发文档

xTab 脚本组件是运行在桌面卡片中的小型应用。一个组件由一个 JavaScript 文件组成，包含脚本信息、界面、样式和交互逻辑。你可以使用内置 Vue 3 编写模板，通过 GM API 保存数据、请求接口、加载在线库和打开网页。

## 快速开始

1. 打开组件库，选择「+ 自定义组件」，类型选择「脚本」。
2. 粘贴完整脚本，在文件头部填写 `@name` 和 `@description`。
3. 点击「运行预览」，检查界面和交互。
4. 设置卡片的宽、高布局范围，点击「添加到桌面」。
5. 在桌面上验证数据保存；网络和云端功能需要登录账号。

名称和说明统一在脚本头部定义。修改组件名称或说明时，编辑对应的头部字段并保存。

下面是一个完整的 Vue 计数器。它包含模板、双向绑定、计算属性、本地保存和错误提示，不依赖账号或网络。

```javascript
// ==UserScript==
// @name Vue 计数器
// @description 使用 Vue 模板显示计数，并按组件保存数据
// @version 1.0.0
// ==/UserScript==

const { createApp, ref, computed } = Vue;
GM_addStyle(`
  #root { height:100%; padding:16px; overflow:auto; background:#eff6ff; color:#183153; }
  #root .counter { display:grid; gap:12px; }
  #root input, #root button { font:inherit; padding:8px; }
  #root strong { font-size:32px; }
  #root button:focus-visible { outline:2px solid #183153; outline-offset:2px; }
`);

// Vue 负责模板和响应式渲染；GM API 负责保存数据。
const app = createApp({
  setup() {
    const cached = GM_getValue('count', 0);
    const count = ref(Number.isSafeInteger(cached) && cached >= 0 ? cached : 0);
    const greeting = ref('今天又前进了一步');
    const doubled = computed(() => count.value * 2);
    const message = ref(GM_info.preview ? '预览数据不会保存到桌面' : '数据属于当前组件');

    function increment() {
      try {
        const next = count.value + 1;
        if (!Number.isSafeInteger(next)) throw Error('计数已达到上限');
        GM_setValue('count', next);
        count.value = next;
        message.value = GM_info.preview ? '仅修改预览数据' : '本地已更新';
      } catch (error) {
        message.value = error instanceof Error ? error.message : '保存失败';
      }
    }
    return { count, greeting, doubled, message, increment };
  },
  template: `
    <section class="counter">
      <label>问候语 <input v-model="greeting" maxlength="40"></label>
      <h3>{{ greeting }}</h3>
      <strong aria-live="polite">{{ count }}</strong>
      <span>两倍计数：{{ doubled }}</span>
      <button type="button" @click="increment">+ 1</button>
      <small v-if="message" role="status">{{ message }}</small>
    </section>
  `,
});

// 将 Vue 捕获的渲染与生命周期异常交给沙箱错误提示。
app.config.errorHandler = (error) => {
  setTimeout(() => { throw error; }, 0);
};
app.mount(root);
```

计数在每次点击后保存；问候语用于演示双向绑定，仅保存在内存中。预览中的数据修改只影响预览副本。

## 脚本头部

每个脚本必须在文件开头声明元信息：

```javascript
// ==UserScript==
// @name 我的组件
// @description 说明组件的用途与主要功能
// @version 1.0.0
// @author 作者名称
// ==/UserScript==
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `@name` | 是 | 组件名称，去掉首尾空白后 1–20 字符 |
| `@description` | 是 | 组件说明，去掉首尾空白后 1–200 字符 |
| `@version` | 否 | 脚本版本，建议使用 `1.0.0` 形式 |
| `@author` | 否 | 作者名称 |

字符长度按 JavaScript 字符串的 `length` 计算。

- 头部以 `// ==UserScript==` 开始，以 `// ==/UserScript==` 结束，两者各占一行。
- 文件开头允许 BOM 和空白行，头部必须位于第一个非空位置。换行支持 LF 和 CRLF。
- 字段名区分大小写，每个已知字段只能出现一次；字段值为单行文本，不含控制字符。
- 名称和说明均不能为空。缺失、重复、超长或未闭合的头部会阻止预览、保存和运行。
- 其他字段作为注释保存，不授予权限、不加载依赖，也不控制脚本执行范围。
- 预览标题、桌面名称和 `GM_info.name` 取自 `@name`；组件说明和 `GM_info.description` 取自 `@description`。
- 修改名称和说明不会改变组件实例 ID，也不会改变该组件的数据归属。

## 编写界面

### 文件结构

脚本由头部、样式、界面和业务逻辑组成，源码总长最多 50,000 字符，包含头部和内联模板。

| 内容 | 编写位置 |
| --- | --- |
| 名称与说明 | 文件头部的 `@name`、`@description` |
| CSS | `GM_addStyle(css)` 的字符串或元素内联样式 |
| Vue 模板 | 组件选项的 `template` 字符串 |
| 响应式状态与方法 | `setup()` 或 Options API |
| 原生 DOM | 在 `root` 内用 DOM API 创建元素 |
| 网络、存储、事件 | JavaScript 函数与事件处理方法 |

脚本以严格模式执行，使用普通 JavaScript 语法。异步代码放入 `async` 函数，不使用顶层 `await`、静态 `import` 或 `export`。编辑器接收 JavaScript，不直接编译 `.vue`、`<script setup>`、TypeScript 或 JSX。

### Vue 3

运行环境内置 Vue 3.5.26，包含运行时和模板编译器，通过全局 `Vue` 或 `window.Vue` 访问。使用 `Vue.version` 可以读取版本。

- 使用 `createApp({ setup, template }).mount(root)` 挂载应用。
- 支持 `ref`、`reactive`、`computed`、`watch`、组件、插槽以及 `v-if`、`v-for`、`v-model`、`@click` 等模板语法。
- Vue 无需登录或在线下载。扩展中可离线使用；网页版需要能够加载站点资源。
- 每张卡片有独立的 Vue 应用和状态。组件不共享桌面的路由、状态管理、UI 组件库或样式。
- `setup()` 中可以调用 GM API；模板需要的状态和方法应从 `setup()` 返回。
- 响应式状态不会自动持久化。保存时提取普通 JSON 数据，不把 ref 或响应式代理直接交给存储接口。
- 在线 Vue 插件通过 `GM_loadLibrary` 加载，在挂载前按插件说明调用 `app.use()` 或注册组件。插件的额外样式需要自行通过 `GM_addStyle` 提供。

模板使用开发者编写的静态字符串；接口或用户输入的文本用 `{{ value }}` 展示。不要把外部 HTML 编译为模板或直接交给 `v-html`。

### 样式与布局

`root` 默认占满卡片。推荐设置 `height:100%`、合适的内边距和 `overflow:auto`，使用 flex、grid、百分比和 `clamp()` 适配用户调整的卡片尺寸。flex 子区域按需设置 `min-width:0`、`min-height:0`，避免内容撑开布局。

CSS 选择器建议以 `#root` 限定范围。使用系统字体；图片可使用内联 SVG、data 图片或 Blob URL。远程图片先通过 `GM_fetch` 获取，再转换为允许的图片地址。外部样式表、远程字体、iframe 和 Worker 不可用。

交互控件使用原生 button、input 等元素，给输入框提供标签并保留焦点样式。长文本可滚动，状态提示使用 `role="status"` 等合适属性。正文默认禁止文本选择，输入框、textarea 和可编辑区域支持文本选择。

## 运行环境与预览

每张卡片在独立沙箱 iframe 中执行。脚本可以操作当前卡片 DOM，但不能访问桌面页面、账号令牌或扩展 API。网络请求与云端存储通过 GM API 完成，不使用原生 fetch、XHR、WebSocket 或 localStorage。

| 能力 | 桌面运行 | 编辑器预览 |
| --- | --- | --- |
| Vue、DOM、CSS | 可用 | 可用 |
| 本地存储 | 读写当前组件数据 | 读写临时副本 |
| `GM_fetch` | 登录后可用 | 不可用 |
| `GM_cloudStorage` | 登录后可用 | 不可用 |
| `GM_loadLibrary` | 登录后可用 | 登录后可用 |
| `GM_openURL` | 用户操作触发 | 不打开网页 |

用 `GM_info.preview` 区分预览和桌面。预览应展示演示业务数据；在线库可以正常加载，用于呈现界面。再次运行预览会重新初始化，预览数据不会随「添加到桌面」保存。

### 初始化与生命周期

先读取本地数据、创建界面并绑定事件，再异步加载数据或额外依赖。初始化检查时限约 8 秒；避免返回耗时的初始化 Promise、执行长时间同步计算或使用异步 `setup()` 等待首屏。

桌面模式可以在初始化后自动异步取数，不要求先点击。请求期间显示加载状态，失败时保留已有内容并提供重试。

修改源码、切换运行开关或重新打开桌面会重新执行脚本，内存状态随之重置。脚本只在页面中运行，不提供常驻后台任务或跨组件通信。

同一脚本重新创建 Vue 应用前应先调用 `app.unmount()`；自己建立的定时器、监听和 Blob URL 应及时清理。销毁 iframe 不等同于调用 Vue 的 `app.unmount()`，不要依赖关闭页面时触发 `onUnmounted` 来保存数据。已经提交的请求可能继续完成，关闭卡片不会撤销云端写入。

## API 参考

`JSONValue` 表示 `null`、布尔、有限数字、字符串，以及由这些值组成的数组和普通对象。数据同时需要满足对应接口的容量、深度和字段限制。

| API | 返回值 | 用途 |
| --- | --- | --- |
| `root` | `HTMLElement` | 卡片根容器 |
| `Vue` | Vue 3 全局对象 | 模板与响应式界面 |
| `GM_info` | 元信息对象 | 名称、说明、预览标记与初始数据 |
| `GM_addStyle(css)` | `HTMLStyleElement` | 添加样式 |
| `GM_getValue(key, fallback?)` | 已保存的值或默认值 | 读取本地数据 |
| `GM_setValue(key, value)` | `undefined` | 更新本地数据 |
| `GM_deleteValue(key)` | `undefined` | 删除本地键 |
| `GM_fetch(url, options?)` | `Promise<GMResponse>` | HTTPS 请求 |
| `GM_cloudStorage.getItem(key)` | `Promise<JSONValue>` | 读取云端键，缺失返回 null |
| `GM_cloudStorage.setItem(key, value)` | `Promise<void>` | 写入云端键 |
| `GM_cloudStorage.removeItem(key)` | `Promise<void>` | 删除云端键 |
| `GM_cloudStorage.keys()` | `Promise<string[]>` | 列出云端键 |
| `GM_loadLibrary(url)` | `Promise<void>` | 加载在线 JavaScript 库 |
| `GM_openURL(url)` | `undefined` | 打开网页 |

API 章节中的代码片段用于嵌入完整脚本，异步操作均需放在函数中并处理异常。

### `root`

卡片根元素 `<main id="root">`，宽高默认均为 100%。Vue 应用挂载到该元素；原生写法可以通过 `document.createElement` 创建子元素。静态 HTML 可写入 `root.innerHTML`，外部文本使用 `textContent`。

### `GM_info`

| 属性 | 类型 | 说明 |
| --- | --- | --- |
| `name` | `string` | 头部 `@name` 的值 |
| `description` | `string` | 头部 `@description` 的值 |
| `preview` | `boolean` | 是否在编辑器预览中，不表示登录状态 |
| `data` | `JSONValue` | 组件初始业务数据的副本，默认 `{}` |

`GM_info` 的顶层属性只读。修改 `data` 内的嵌套值不会自动保存；持久化请使用存储接口。

### `GM_addStyle(css)`

接收 CSS 字符串，在当前沙箱添加样式并返回 style 元素。每次调用都会添加新的元素，同一份样式应在初始化时添加一次。

```javascript
GM_addStyle('#root { height:100%; padding:16px; overflow:auto; }');
```

## 本地存储

本地数据按组件实例隔离，适合设置、少量记录和离线缓存。数据随桌面配置保存，登录后可参与桌面同步。

| 方法 | 参数与行为 |
| --- | --- |
| `GM_getValue(key, fallback?)` | key 为字符串；存在时返回值的 JSON 深拷贝，缺失时返回 fallback，默认 null |
| `GM_setValue(key, value)` | key 为字符串，value 为 JSONValue；更新数据并通知宿主保存 |
| `GM_deleteValue(key)` | 删除指定字符串键，键不存在时无操作 |

读取结果修改后需要显式写回。缺失时传入的 fallback 直接返回，不作深拷贝。

下面的 `showStatus(message)` 由调用方提供，用于更新界面提示；在 Vue 中可以传入 `(text) => { message.value = text; }`。函数返回布尔值表示操作是否成功。

```javascript
function saveTheme(theme, showStatus) {
  try {
    const saved = GM_getValue('preferences', {});
    const preferences = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
    GM_setValue('preferences', { ...preferences, theme });
    showStatus(GM_info.preview ? '仅修改预览数据' : '本地已更新');
    return true;
  } catch (error) {
    showStatus('设置保存失败：' + (error instanceof Error ? error.message : '请重试'));
    return false;
  }
}
```

`GM_setValue` 同步执行数据校验，失败时保留原数据；成功返回表示本地状态已更新并发出保存通知，不代表磁盘写入或桌面云同步已经完成。它不返回 Promise。

### 容量与数据规则

- 单组件全部键值合计最多 **1 MiB**，计入整份桌面快照的 **4 MiB** 总额。
- 大小按 JSON 序列化后的 UTF-8 字节数计算，包含键名和结构。1 MiB = 1,048,576 字节。
- 整个存储对象作为第 0 层，最大深度 12；每个对象最多 300 个字段，每个数组最多 1000 项。
- 不存储函数、undefined、Symbol、BigInt、NaN、Infinity、循环引用或类实例。序列化可能改变或丢弃这些值，也可能直接报错。

| 字段 | 限制 |
| --- | --- |
| 所有对象键 | 禁止 `__proto__`、`prototype`、`constructor`、`token`、`accessToken`、`refreshToken`、`password`、`smsCode`、`authorization`，不区分大小写 |
| `src/url/href/iframeSrc/thumb/bgColor` | 不接受 javascript、vbscript、file 协议地址 |
| `src/url/href/iframeSrc/thumb` | data 地址仅接受 PNG/JPEG/WebP/GIF 的 Base64 图片 |
| `content` | 不接受含 script、iframe、object、embed、事件属性或 javascript 协议的字符串 |

读取后先验证数据结构；集中保存相关变更，避免高频重复写入大型对象。

## 云端存储

`GM_cloudStorage` 需要登录账号，数据按“账号 + 组件实例 ID”隔离，单组件全部键值总计最多 **50 MiB**。同名组件或相同源码创建的组件拥有独立数据；跨设备访问同一份数据需要同步同一个组件实例。

云端存储独立于桌面快照，不计入 4 MiB 快照额度，也不随桌面备份导出。本地与云端没有自动数据映射或离线写入队列。

| 方法 | 参数 | 结果 |
| --- | --- | --- |
| `getItem(key)` | 字符串键 | 保存的 JSON 值；缺失返回 null |
| `setItem(key, value)` | 字符串键、JSONValue | 成功返回 undefined |
| `removeItem(key)` | 字符串键 | 成功返回 undefined；键缺失时无操作 |
| `keys()` | 无 | 字符串键数组，不保证排序 |

所有方法返回 Promise。保存的 null 与键缺失都通过 `getItem` 返回 null，需要区分时用 `keys()` 检查。

下例通过 `showStatus(message)` 更新界面，并返回是否成功，调用方可以据此决定后续操作。

```javascript
async function savePreferences(preferences, showStatus) {
  if (GM_info.preview) {
    showStatus('预览模式不保存云端数据');
    return false;
  }
  try {
    await GM_cloudStorage.setItem('preferences', preferences);
    showStatus('云端保存成功');
    return true;
  } catch (error) {
    showStatus('云端保存失败：' + (error instanceof Error ? error.message : '请重试'));
    return false;
  }
}
```

### 数据规则与一致性

- 键长度 1–128，不含控制字符；键和嵌套对象字段禁止 `__proto__`、`prototype`、`constructor`，不区分大小写。
- 值必须是纯 JSON。以单次写入值为第 0 层，最大深度 32，每个对象或数组最多 10,000 项。
- 50 MiB 按整个组件 JSON 的 UTF-8 字节数计算，拆成多个键不会增加总额度。图片、音视频等附件不适合放入 JSON 存储。
- `setItem` 和 `removeItem` 成功表示服务端已完成操作。读取等待约 60 秒，写入约 120 秒，列键和删除约 30 秒，脚本不能自定义时限。
- 同一键的并发写入采用后写覆盖；“读取 → 修改 → 写入”不是事务，不提供自动冲突合并。独立记录可使用独立键减少相互覆盖。
- 超时不代表写入一定未完成，重试前按业务需要重新读取确认。读取失败时保留已有数据，不把失败当作空结果覆盖保存。

界面应明确区分“本地已更新”“云端保存成功”和“同步失败”。删除卡片不等于调用 `removeItem`，不要假设云端键会自动清理。

## 网络请求

### `GM_fetch(url, options?)`

需要登录账号，通过 xTab 服务端代理请求 HTTPS 公网地址。请求不携带目标网站的浏览器登录态，也不向目标网站转发 xTab 账号凭据。

```typescript
// 接口类型说明
GM_fetch(url: string, options?: {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';
  headers?: Record<string, string>;
  body?: string;
}): Promise<GMResponse>;
```

| 参数 | 规则 |
| --- | --- |
| `url` | 完整 HTTPS 公网地址，最长 2000 字符，无空白、控制字符或账号密码；拒绝 localhost、内网和受限地址 |
| `method` | 默认 GET，支持 GET/POST/PUT/PATCH/DELETE/HEAD；GET/HEAD 不传 body |
| `headers` | 普通对象，仅支持 Accept、Content-Type、Accept-Language；名称不区分大小写，值最长 500 字符且不能换行 |
| `body` | 字符串，UTF-8 编码后最多 256 KiB；JSON 需自行序列化并设置 Content-Type |

不支持 Cookie、Authorization、自定义鉴权头、FormData、Blob、ArrayBuffer 或流式请求。`signal`、`credentials`、`mode`、`timeout`、`redirect` 等选项不可用。

响应体上限 **5 MiB**，不自动跟随 3xx 跳转。上游请求时限约 20 秒，脚本端总等待上限约 32 秒。服务端可能因共享容量限制拒绝请求，应合并重复操作、设置忙碌状态并采用有限重试。

### `GMResponse`

| 成员 | 类型 | 说明 |
| --- | --- | --- |
| `status` | `number` | 上游 HTTP 状态码 |
| `ok` | `boolean` | 状态码为 2xx 时为 true |
| `headers` | 普通对象 | 小写键名，可包含 content-type、cache-control、last-modified、etag、location |
| `text()` | `Promise<string>` | 文本正文；二进制响应返回空字符串 |
| `json()` | `Promise<JSONValue>` | 解析文本 JSON；非文本或无效 JSON 时拒绝 |
| `base64()` | `Promise<string>` | 二进制正文的 Base64，不含 data 前缀；文本响应返回空字符串 |

`headers` 使用 `res.headers['content-type']` 读取。响应对象只提供表中的属性和方法，没有 `headers.get()`、`blob()`、`arrayBuffer()` 或流式读取接口。正文方法允许重复读取。

服务端根据 Content-Type 区分文本和二进制，文本按 UTF-8 解码。图片可在检查 MIME 后，用 `base64()` 结果组成 `data:image/png;base64,...` 等允许的地址。

HTTP 404、500 等响应需要通过 `res.ok` 判断；登录、网络、参数、超限或超时错误会拒绝 Promise。成功状态也不保证正文是有效 JSON。

以下片段要求接口返回 `{ "text": "内容" }`。填写真实地址后调用 `loadText()`；地址为空或处于预览时展示演示数据。

```javascript
const API_URL = '';
async function loadText() {
  if (GM_info.preview || !API_URL) {
    root.textContent = '演示内容';
    return;
  }
  root.textContent = '正在加载…';
  try {
    const res = await GM_fetch(API_URL, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw Error('HTTP ' + res.status);
    const data = await res.json();
    if (!data || typeof data.text !== 'string') throw Error('响应缺少 text 字段');
    root.textContent = data.text || '暂无内容';
  } catch (error) {
    root.textContent = '加载失败：' + (error instanceof Error ? error.message : '请重试');
  }
}
```

这个片段使用原生 DOM；在 Vue 应用中应将结果写入 `ref`，交由模板渲染，不直接修改已挂载区域的 DOM。

## 在线库

### `GM_loadLibrary(url)`

接收完整 HTTPS JavaScript 文件地址，返回 `Promise<void>`。下载并在当前沙箱全局环境执行成功后，按库的文档访问 `window.库名`。返回值不包含模块导出。

桌面与预览均可使用，均需要登录。Vue 已内置，无需通过此方法加载。在线库与当前组件共用沙箱和 DOM，不获得扩展 API、账号令牌或额外联网权限。

GM 方法提供给用户脚本，不会自动成为在线库可访问的全局变量。库需要存储或请求能力时，应通过其参数或回调显式传入对应 GM 方法，不依赖 `window.GM_fetch` 等入口。经回调调用时仍遵守登录和预览规则。

| 项目 | 规则 |
| --- | --- |
| 格式 | 浏览器经典脚本，支持挂到 window/globalThis 的 UMD、IIFE 或独立普通脚本 |
| 地址 | HTTPS 公网地址，最长 2000 字符，无账号密码、空白、控制字符或 URL 片段；不跟随重定向 |
| 请求 | 固定 GET，不传正文、自定义请求头或目标站点登录信息 |
| 响应 | HTTP 2xx、非空 UTF-8 文本；MIME 为 text/javascript 或 application/javascript，忽略大小写及类型参数 |
| 大小 | 单文件最多 5 MiB，不计入组件源码或存储额度 |
| 等待 | 下载总等待上限约 32 秒，不限制或中断库内同步计算 |
| 导出 | 从库声明的全局入口读取，不自动推断变量名 |

不支持 ESM import/export、纯 CommonJS、npm 包名、自动依赖解析或自动下载分包、CSS、字体、Worker。使用固定版本的浏览器单文件构建，并确认其功能符合沙箱限制。

### 加载顺序与缓存

- 有依赖关系的库按顺序 `await`；不同地址的并发调用不保证完成顺序。
- 相同规范化 URL 在同一 iframe 内共享加载任务。加载成功后再次调用直接完成，不重复下载或执行；查询参数保留在地址中。
- 缓存仅属于当前 iframe，不跨组件共享。刷新、重开预览或重建组件后重新加载，在线库不保证离线可用。
- 下载、状态码或 MIME 校验失败时不会执行代码，可以再次调用重试。
- 语法或同步执行错误会拒绝 Promise，同一 iframe 内该地址保持失败状态，需要重启组件后再尝试。部分执行产生的副作用无法回滚。
- Promise 完成表示库的同步代码已执行，库自己的异步初始化仍需等待其 ready 接口。
- 组件销毁或账号变化后，不执行过期下载结果。

以下完整脚本展示加载流程。填写真实地址，并按目标库文档替换 `ExampleLibrary` 和 `format`；地址为空时不联网。

```javascript
// ==UserScript==
// @name 在线库示例
// @description 加载指定的在线库并显示格式化后的演示数据
// ==/UserScript==

const LIBRARY_URL = ''; // 填写固定版本的 HTTPS 浏览器库文件地址。
root.textContent = LIBRARY_URL ? '正在加载组件依赖…' : '请先配置在线库地址';

// 先显示卡片，再异步加载依赖。
async function initializeLibrary() {
  if (!LIBRARY_URL) return;
  try {
    await GM_loadLibrary(LIBRARY_URL);
    // ExampleLibrary 和 format 为示意名称，请按目标库的实际文档替换。
    const library = window.ExampleLibrary;
    if (!library || typeof library.format !== 'function') {
      throw Error('库已执行，但未找到预期的全局入口');
    }
    root.textContent = library.format('演示数据');
  } catch (error) {
    root.textContent = '依赖加载失败：' + (error instanceof Error ? error.message : '请重试');
  }
}
void initializeLibrary();
```

## 打开网页

### `GM_openURL(url)`

在真实的 `click` 或 `keydown` 事件处理函数中调用，打开一个普通 HTTP/HTTPS 网页。网址最长 300 字符，不包含账号密码，推荐使用完整协议。

```javascript
const button = document.createElement('button');
button.type = 'button';
button.textContent = '打开官网';
button.addEventListener('click', () => {
  try {
    GM_openURL('https://www.ycwlsoft.com');
  } catch (error) {
    button.textContent = '打开失败：' + (error instanceof Error ? error.message : '请重试');
  }
});
root.append(button);
```

应在任何 `await` 之前调用：手势有效期约 500 毫秒，一次手势只使用一次打开机会，连续打开另有约 1 秒间隔保护。初始化和人工派发事件不能获得打开权限。

预览不会打开网页。返回 `undefined` 不代表新标签页已成功打开，浏览器可能拦截弹窗。

## 错误处理与调试

同步存储等操作使用 `try/catch`，异步请求使用 `await` 和 `try/catch`。向用户提供可见的失败状态，不能只在控制台记录业务错误。Vue 的渲染与生命周期异常可通过 `app.config.errorHandler` 统一处理，参考快速开始示例。

| 问题 | 检查方式 |
| --- | --- |
| 头部校验失败 | 检查起始位置、结束标记、必填字段、重复字段和长度 |
| 脚本未完成初始化 | 检查同步计算、循环及初始化阶段返回的耗时 Promise，先渲染首屏 |
| 预览无法请求接口或云端 | 用 `GM_info.preview` 返回演示数据，在桌面登录后验证真实请求 |
| 请求失败或账号发生变化 | 检查登录状态，登录后重新打开当前组件 |
| HTTP 成功但 JSON 解析失败 | 检查响应正文、Content-Type，以及空正文或 HTML 响应 |
| 存储超限 | 减少当前组件总数据量；拆成多个键不增加总额度 |
| 云端数据被覆盖 | 检查同键多设备写入，按业务设计覆盖或合并策略 |
| 库文件无法加载 | 检查登录、HTTPS 直达地址、MIME、文件大小与浏览器构建格式 |
| 库加载后找不到对象 | 核对库声明的全局入口和异步初始化步骤 |
| 图片未显示 | 检查 data/blob 地址、图片格式和 MIME |
| 点击后没有打开网页 | 检查真实用户事件、调用时机、网址、预览状态与弹窗限制 |

### 自测要点

- 头部完整，预览标题、桌面名称和脚本元信息一致。
- 预览使用演示业务数据，本地修改不会写入桌面组件。
- 未登录、加载中、空数据、网络失败和存储失败都有明确提示。
- 接口响应和存储先验证再渲染，外部内容不会直接执行或拼成 HTML。
- 本地数据刷新后可恢复；同一源码创建的两个组件数据相互独立。
- 连续点击不会重复提交，失败重试不会产生重复业务记录。
- 小尺寸卡片仍可操作，长文本可滚动，键盘可以访问主要控件。
- 重建应用时没有重复事件、定时器或未释放资源。

## 使用 AI 生成脚本

将本文档与以下需求一起提供给 AI。接口应提供真实地址和响应样例；在线库应提供固定版本地址及使用说明。

```text
请根据 xTab 脚本组件开发文档生成一个完整 JavaScript 脚本。

脚本名称：
脚本说明：
主要功能与交互：
界面风格与尺寸：
数据来源及接口响应样例：
本地存储内容：
云端存储内容及覆盖规则：
在线库地址与全局入口（如需要）：
预览演示数据：
加载、空结果、未登录和失败提示：

编写要求：
1. 文件头部必须包含唯一、非空的 @name 和 @description，名称与说明只在头部定义。
2. 使用内置 Vue 3 的 setup() + template 编写界面，样式通过 GM_addStyle 添加。
3. 只输出一个 JavaScript 文件，不输出 .vue、TypeScript 或 JSX，不使用顶层 await。
4. 先渲染本地内容；预览不调用 GM_fetch、云端存储或打开网页。
5. 需要额外在线库时使用 GM_loadLibrary，加载完成后再使用库的全局入口。
6. 只使用文档列出的 API，网络与存储操作处理异常，数据写入前转换为普通 JSON。
7. 校验接口和存储数据；明确区分本地更新、云端成功与同步失败。
8. 缺少真实接口时使用演示数据，不编造接口或运行环境能力。
```
