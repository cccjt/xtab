# xTab 自定义脚本开发文档

> **状态：待确认稿，2026-12-09。** 本次仅整理文档，不修改运行时、编辑器或官网。确认后再按文末交付范围实施。
>
> 本文根据当前工作区代码核对，不代表线上版本已经具备全部能力。旧版文档中的 `GM_getService` 已移除；请勿继续生成该调用。第 1–10 节为拟发布正文，第 11 节为审阅与实施说明。

## 1. 先了解组件

自定义脚本用一个 JavaScript 文件，在 xTab 桌面上绘制一张可交互卡片。HTML、CSS 和逻辑都写在这个文件里；适合计数器、待办、收藏、信息卡片和小型工具。

它不是油猴运行环境，也不会注入其他网站。无需写完整 HTML 页面、安装依赖或构建项目。

| 项目 | 当前能力 |
| --- | --- |
| 脚本 | 单文件 JavaScript，非空，最多 50,000 个 JavaScript 字符串长度单位 |
| 界面 | 在 `root` 内创建 DOM，使用 `GM_addStyle` 添加样式 |
| 本地数据 | 每个组件实例最多 1 MiB，计入整份桌面快照 4 MiB |
| 云端数据 | 登录后可用，按账号和组件实例隔离，单组件总计 50 MiB |
| 网络 | 登录后通过 `GM_fetch` 请求符合规则的 HTTPS 公网地址 |
| 打开网页 | 通过真实点击或键盘操作调用 `GM_openURL` |
| 生命周期 | 桌面中的卡片存活时运行；关闭页面后不继续后台执行 |
| 预览 | 支持界面和临时本地数据；不访问网络、云端，也不打开网页 |

容量按序列化后的 UTF-8 字节数计算，1 MiB = 1,048,576 字节。中文、表情的字节数与字符数不同。

### 添加与调试

1. 打开组件库，选择「+ 自定义组件」，类型选择「脚本」。
2. 在名称输入框填写 1–20 字符的名称，粘贴完整 JavaScript。
3. 点击「运行预览」，检查布局、按钮和空状态。
4. 调整底部宽、高布局范围，点击「添加到桌面」。
5. 网络和云端功能需要添加到桌面、登录账号后再验证。编辑已有组件时，可以通过运行开关暂停脚本。

预览使用已有组件本地数据的副本；新建组件从空数据开始。预览中的修改不会保存到真实组件，也不会随着「添加到桌面」一并带入。再次运行预览会重新初始化。

## 2. 可直接运行的最小示例

以下计数器不依赖账号或网络，可以直接粘贴到编辑器。数据验证、保存失败提示和预览提示都包含在示例中。

```javascript
// ==UserScript==
// @name 我的计数器
// @version 1.0.0
// @description 按组件保存计数，预览数据不落盘
// ==/UserScript==

GM_addStyle(`
  #root { height:100%; overflow:auto; padding:16px; display:flex;
    flex-direction:column; align-items:center; gap:12px;
    background:#eff6ff; color:#183153; font-family:inherit; }
  #root strong { font-size:clamp(24px, 8vw, 48px); }
  #root button { padding:8px 16px; border:0; border-radius:10px;
    background:#1677ff; color:#fff; cursor:pointer; }
  #root button:focus-visible { outline:2px solid #183153; outline-offset:3px; }
  #root small { overflow-wrap:anywhere; }
`);
root.innerHTML = '<strong aria-live="polite"></strong><button type="button">+ 1</button><small role="status"></small>';
const number = root.querySelector('strong');
const message = root.querySelector('small');
const saved = GM_getValue('count', 0);
let count = Number.isSafeInteger(saved) && saved >= 0 ? saved : 0;
number.textContent = String(count);
message.textContent = GM_info.preview ? '预览模式：修改不会保存到桌面' : '数据属于当前组件';

// 先通过存储校验，再更新界面；避免失败时显示已经保存。
root.querySelector('button').addEventListener('click', () => {
  try {
    const next = count + 1;
    if (!Number.isSafeInteger(next)) throw Error('计数已达到上限');
    GM_setValue('count', next);
    count = next;
    number.textContent = String(count);
    message.textContent = GM_info.preview ? '仅修改预览数据' : '已更新本地数据';
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : '保存失败，请重试';
  }
});
```

## 3. 文件结构与运行方式

### 头部、样式与 HTML

UserScript 头部**可选**，建议写 `@name`、`@author`、`@version` 和 `@description`，方便人工阅读。当前引擎不解析头部：`@name` 不会填写或覆盖名称输入框；`@grant`、`@require`、`@match` 不会授予权限、加载依赖或控制运行范围。

- JavaScript 直接写在文件主体中，按严格模式执行。不支持顶层 `await`、静态 `import` 或 `export`。
- CSS 放在 `GM_addStyle(css)` 的字符串中，也可设置元素 `style`。建议以 `#root` 限定选择器。
- HTML 用 `root.innerHTML` 写入静态模板，或用 `document.createElement` 创建。不要添加 `html/head/body`、`script`、`iframe` 等页面或执行容器。
- 来自接口、存储或用户输入的文本用 `textContent` 展示，不直接拼入 `innerHTML`。
- 不依赖外部 JS、CSS、字体，不使用 `eval`、`new Function` 或动态导入执行额外代码。这是脚本编写约束，不能把它理解成每种写法都会被宿主逐项检测。

### 初始化与重建

先读取本地数据、渲染可用界面、绑定事件，再执行异步操作。异步逻辑放进有错误处理的 `async` 函数。

宿主在初始化消息发出约 8 秒后检查是否收到完成信号。这不是网络超时，也不代表所有异步数据已经加载完毕；不要把死循环或大规模同步计算当作可安全超时终止的任务。

**当前桌面模式允许初始化后异步加载网络或云端数据**，没有“必须点击后才能请求”的限制。应先显示缓存或占位，且用 `GM_info.preview` 跳过预览中的请求。打开网页则必须由真实用户操作触发。

修改源码、切换运行开关或重新打开桌面会重新执行脚本。内存变量不会自动保留。销毁 iframe 会释放其中的定时器和事件，但脚本自己反复重绘时，仍需避免重复绑定、重复定时器及未释放的 Blob URL。已提交的云端操作可能继续完成，关闭卡片不等于撤销操作。

当前没有公开的生命周期钩子、后台任务、组件间通信或账号信息 API。不要访问 `parent/top`、宿主桥接对象、扩展 API 或自行发送宿主消息。

## 4. API 速查与基础接口

下表中的 `JSONValue` 指 `null`、布尔值、有限数字、字符串，以及由这些值组成的数组和普通对象；调用前还需满足对应存储的大小与字段约束。

| API | 返回值 | 用途 |
| --- | --- | --- |
| `root` | `HTMLElement` | 当前卡片的 `<main id="root">` |
| `GM_addStyle(css)` | `HTMLStyleElement` | 向当前沙箱插入样式 |
| `GM_getValue(key, fallback?)` | 已保存的值，或 fallback | 同步读取本地数据 |
| `GM_setValue(key, value)` | `undefined` | 同步更新沙箱本地数据并通知宿主保存 |
| `GM_deleteValue(key)` | `undefined` | 删除本地键，缺失时无操作 |
| `GM_info` | `{ name, preview, data }` | 名称、预览标记、初始业务数据 |
| `GM_fetch(url, options?)` | `Promise<GMResponse>` | 服务端 HTTPS 代理请求 |
| `GM_cloudStorage.getItem(key)` | `Promise<JSONValue>` | 读取云端键，不存在返回 `null` |
| `GM_cloudStorage.setItem(key, value)` | `Promise<void>` | 写入云端键 |
| `GM_cloudStorage.removeItem(key)` | `Promise<void>` | 删除云端键，缺失时无操作 |
| `GM_cloudStorage.keys()` | `Promise<string[]>` | 列出当前组件的云端键 |
| `GM_openURL(url)` | `undefined` | 请求在新标签页打开网页 |

### `root` 与 `GM_addStyle`

`root` 默认占满卡片。样式仅影响当前 iframe，不会给桌面设置主题。`GM_addStyle` 每调用一次都会插入一个新 `style` 元素；不要在每次渲染时重复追加同一份样式。

### `GM_info`

- `name: string`：编辑器填写的组件名称，不从 UserScript 注释头读取。
- `preview: boolean`：是否运行在编辑器预览中。它不是登录标记，不能据此判断账号是否已登录。
- `data: JSONValue`：宿主提供的 `scriptData` 副本，默认 `{}`；用于既有业务或迁移数据，不是网络响应、本地存储或云端存储。普通新建脚本不必依赖它。

`GM_info` 顶层被冻结；修改其中 `data` 的嵌套内容不会自动保存。需要持久化的数据请显式调用存储接口。

## 5. 本地存储与云端存储

### 选择哪一种

| 对比 | 本地 `GM_*Value` | 云端 `GM_cloudStorage` |
| --- | --- | --- |
| 登录要求 | 不需要 | 需要 |
| 调用方式 | 同步，可能抛错 | 异步，必须处理 Promise 拒绝 |
| 隔离范围 | 当前桌面中的组件实例 | 当前账号 + 稳定的组件实例 ID |
| 容量 | 单组件全部键值合计 1 MiB | 单组件全部键值合计 50 MiB |
| 桌面快照 | 计入 4 MiB 总额，可随桌面配置同步 | 独立接口，不计入桌面快照，也不随桌面备份导出 |
| 适合内容 | 偏好、少量记录、离线缓存 | 较多结构化数据、跨设备读取的数据 |
| 预览 | 读写临时副本 | 不可用 |

“本地”不意味着永不上传：登录后的桌面同步可以带上本地组件数据。云端与本地之间没有自动映射，也没有内置离线写入队列。

同名组件、同一份源码新建的两个组件不共享云端数据。跨设备访问同一份数据，需要同一账号并通过桌面同步保留同一组件 ID。不要以“删除后重新添加”作为恢复云端数据的办法，也不要假设删除卡片会自动清理云端键。

### 本地方法的准确语义

- 键按字符串使用。`GM_getValue('key')` 在缺失时返回 `null`；传入第二个参数时返回该默认值。
- 已保存的值读取后是 JSON 深拷贝；修改副本不等于保存。缺失时的 `fallback` 直接返回，不承诺深拷贝。
- `GM_setValue` 会先序列化、校验当前组件的整份数据。同步失败时不替换旧数据。成功返回只表示沙箱已接受并发送保存消息，**不表示磁盘或云同步已完成**；目前没有等待落盘的 Promise 或回执接口。
- `GM_deleteValue` 删除一个键。批量更新应先构造对象再写入，避免每输入一个字符就保存大对象。

本地限制作用于整个存储对象，包括顶层键和嵌套值：

| 项目 | 规则 |
| --- | --- |
| 深度 | 以整个存储对象为第 0 层，最大深度 12 |
| 对象字段 | 每个对象最多 300 个字段，包括顶层存储对象 |
| 数组长度 | 每个数组最多 1000 项 |
| 禁止字段名 | 不区分大小写：`__proto__`、`prototype`、`constructor`、`token`、`accessToken`、`refreshToken`、`password`、`smsCode`、`authorization` |
| 地址字段 | `src/url/href/iframeSrc/thumb/bgColor` 不接受 `javascript:`、`vbscript:`、`file:`；前五种字段的 `data:` 仅接受 PNG/JPEG/WebP/GIF Base64 图片 |
| `content` 字段 | 不接受含脚本、iframe、object、embed、事件属性或 `javascript:` 的字符串 |

应传入纯 JSON 数据，不使用函数、`undefined`、Symbol、BigInt、NaN、Infinity、循环引用或类实例。当前 JSON 序列化可能丢弃字段、改变类型或直接报错，不能依赖它完整保留这些值。

### 云端方法与一致性

- 键长度 1–128，不含控制字符；键与嵌套对象字段都不允许 `__proto__`、`prototype`、`constructor`，不区分大小写。
- 值必须为纯 JSON；以单次写入的值为第 0 层，最大深度 32，每个对象或数组最多 10,000 项。
- 50 MiB 是整个组件的总额度，包含所有键、值及 JSON 结构；拆成多个键不会增加额度。Base64 会额外增加体积，不适合保存大附件。
- `getItem` 的缺失值与主动保存的 `null` 都返回 `null`；需要区分时用 `keys()` 检查。不要依赖键列表的排序。
- `setItem` / `removeItem` 成功返回表示服务端操作已成功；失败或超时需要显示错误。超时可能发生在服务端已经提交之后，重试前必要时重新读取确认。
- 多设备写同一个键时，后写覆盖先写。`getItem → 修改 → setItem` **不是原子事务**，不会自动解决并发冲突；当前没有版本比较、锁、订阅或自动合并 API。
- 不同设备的独立条目可使用独立键减少互相覆盖；同一条目仍需业务处理覆盖与合并。不要在读取失败时把云端当空数组并直接覆盖保存。

存储业务记录时建议包含 `schemaVersion`，读取时校验形状、迁移旧字段，迁移失败保留旧数据并提示用户。UI 应区分“本地已更新”“云端保存成功”和“尚未同步”，不要吞掉云端异常。

## 6. 网络请求 `GM_fetch`

请求由 xTab 服务端发出，不使用用户访问目标站点时的浏览器登录态。xTab 登录凭据只用于调用自己的代理，不交给脚本，也不会转发给目标站点。

### 参数

```typescript
// 类型说明，不是可直接粘贴的 JavaScript。
GM_fetch(url: string, options?: {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';
  headers?: Record<string, string>;
  body?: string;
}): Promise<GMResponse>;
```

| 参数或限制 | 规则 |
| --- | --- |
| `url` | 完整 HTTPS 公网地址，最长 2000 字符，不含空白、控制字符或账号密码；拒绝 localhost、内网和受限地址 |
| `method` | 默认 GET，可使用上表方法；GET/HEAD 不传 body，即使空字符串也不要传 |
| `headers` | 普通对象，只能设置 Accept、Content-Type、Accept-Language；名称不区分大小写，值最多 500 字符且不含换行 |
| `body` | 字符串，UTF-8 编码后最多 256 KiB；JSON 请自行 `JSON.stringify` 并设置 Content-Type |
| 响应体 | 最多 5 MiB，超过后请求失败 |
| 重定向 | 不自动跟随 3xx；请直接使用最终 HTTPS 地址 |
| 其他 options | 不提供 `signal`、`credentials`、`mode`、`timeout`、`redirect` 等标准 fetch 选项，不依赖这些字段生效 |

不能发送 Cookie、Authorization、自定义鉴权头，也不能传 `FormData`、Blob、ArrayBuffer 或流。需要这些能力的接口目前不适配该 API。

不再限制“每个脚本同时最多两个请求”；服务端仍有共享容量保护，可能返回“网络请求过多”。脚本应避免重复请求、给按钮加忙碌状态，并使用缓存和有限重试。

### 返回对象不是浏览器 `Response`

| 成员 | 语义 |
| --- | --- |
| `status: number` | 上游 HTTP 状态码 |
| `ok: boolean` | 仅 2xx 为 true |
| `headers: object` | 普通对象，按小写字段名读取；可能包含 content-type、cache-control、last-modified、etag、location |
| `text(): Promise<string>` | 文本响应正文；二进制响应返回空字符串 |
| `json(): Promise<JSONValue>` | 解析文本 JSON；二进制响应或无效 JSON 会拒绝 |
| `base64(): Promise<string>` | 二进制正文的 Base64，不含 `data:` 前缀；文本响应返回空字符串 |

没有 `headers.get()`、`blob()`、`arrayBuffer()`、`clone()`、`body` 流或公开的 `url` 属性。正文方法可重复读取，不采用浏览器 Response 的一次性消费语义。

服务端根据 Content-Type 判断文本或二进制；文本按 UTF-8 解码。需要展示远程图片时，可用 `GM_fetch` 读取 PNG/JPEG/WebP/GIF，检查响应 MIME 后把 `await res.base64()` 拼成对应 `data:image/...;base64,` 地址。直接把远程 URL 放进 `<img src>` 会被沙箱策略阻止。

### 错误与等待时间

上游返回 404、500 等状态时，通常仍会得到 `GMResponse`，必须检查 `res.ok`。参数不合法、未登录、代理失败、容量超限或超时则拒绝 Promise。非 JSON 的成功响应也可能在 `res.json()` 时失败。

当前代理的上游请求时限为约 20 秒，完整响应下载另有约 21 秒截止保护；宿主网络请求等待约 30 秒，沙箱等待约 32 秒。因此不能向用户承诺“点击后恰好 20 秒结束”。云端读取等待约 60 秒，写入约 120 秒，列键和删除约 30 秒。它们都不能由脚本自定义。

先给出可操作的加载状态，再捕获异常；失败时保留已有数据。对于 POST、写入或删除，不要无限自动重试，以免产生重复业务操作。

## 7. 打开链接、资源与布局

### 打开链接

使用 `GM_openURL('https://example.com')`，仅支持 HTTP/HTTPS 普通网址，最长 300 字符，不包含账号密码。建议始终给出完整协议。

调用放在真实 `click` 或 `keydown` 事件处理函数中，并在任何 `await` 之前执行。当前手势有效期约 500 毫秒，一次手势只消费一次打开机会，宿主另有约 1 秒间隔保护。初始化调用或人工派发事件不能获得打开权限。

预览中的打开请求会被忽略。`GM_openURL` 返回值不代表新标签页已经打开；浏览器也可能拦截弹窗。不要依赖 `<a target="_blank">` 或 `window.open` 绕过宿主。

### 沙箱内资源

- 使用系统字体、内联 CSS；图片用内联 SVG、data 图片或 Blob URL。远程字体、远程样式、iframe、Worker 及直接网络连接不可用。
- 不使用 `localStorage` 保存业务数据，改用文档列出的存储接口。
- 不把外部响应作为代码执行，也不把不可信 SVG/HTML 直接拼进 DOM。
- 卡片正文默认禁用文本选择，输入框、textarea 和可编辑区域保留选择能力；需要用户编辑或复制的内容应使用合适的输入控件。

### 自适应与交互

根容器设置 `height:100%`、合适内边距和 `overflow:auto`；flex 子面板按需设置 `min-height:0`、`min-width:0`。用 flex/grid、百分比与 `clamp` 适配尺寸，不假设固定像素宽高。

交互使用原生 button/input，给表单控件关联标签，保留键盘焦点样式；错误和保存提示用 `role="status"` 或合适的 live region。分别提供加载、空数据、失败和预览状态，不用空白卡片表示错误。

## 8. 网络与云端组合示例

本示例先显示本地缓存；点击“读取接口”才请求数据，点击“保存到云端”保存当前记录，点击“读取云端”恢复记录。**接口地址为空时不会发请求**；接入时填写返回 `{ "text": "内容" }` 的真实 HTTPS JSON 接口。

预览始终展示演示数据并禁用真实请求按钮；桌面未配置接口时仍可体验本地保存和云端读写。云端的 `note` 是单条记录，多个设备保存时采用后写覆盖，不演示并发合并。

```javascript
// ==UserScript==
// @name 一句话记录
// @version 1.0.0
// @description 本地缓存、HTTPS 取数与云端单条记录
// ==/UserScript==

const API_URL = ''; // 配置真实 HTTPS JSON 接口；保持空字符串不会联网。
GM_addStyle(`
  #root { height:100%; padding:16px; overflow:auto; display:flex;
    flex-direction:column; gap:12px; background:#f7f9fb; color:#26323d; }
  #root p { flex:1; min-height:0; margin:0; overflow:auto; overflow-wrap:anywhere; }
  #root .actions { display:flex; flex-wrap:wrap; gap:8px; }
  #root button { border:0; border-radius:8px; padding:8px 12px;
    background:#1677ff; color:white; cursor:pointer; }
  #root button:disabled { opacity:.5; cursor:default; }
  #root button:focus-visible { outline:2px solid #26323d; outline-offset:2px; }
  #root small { overflow-wrap:anywhere; }
`);
root.innerHTML = '<p></p><div class="actions"><button type="button" data-action="fetch">读取接口</button><button type="button" data-action="save">保存到云端</button><button type="button" data-action="load">读取云端</button></div><small role="status"></small>';
const paragraph = root.querySelector('p');
const status = root.querySelector('small');
const fetchButton = root.querySelector('[data-action="fetch"]');
const saveButton = root.querySelector('[data-action="save"]');
const loadButton = root.querySelector('[data-action="load"]');

// 读取缓存前检查字段，避免旧版本或异常数据破坏渲染。
function validNote(value) {
  return value && typeof value === 'object' && value.schemaVersion === 1 &&
    typeof value.text === 'string' && value.text.length <= 500;
}
const cache = GM_getValue('note', null);
let note = !GM_info.preview && validNote(cache)
  ? cache
  : { schemaVersion: 1, text: '把今天值得记住的一句话留在这里。' };
let busy = false;

// 操作期间禁用按钮，避免本实例重复发请求；不代表跨设备加锁。
function render(message) {
  paragraph.textContent = note.text;
  status.textContent = message;
  fetchButton.disabled = busy || GM_info.preview || !API_URL;
  saveButton.disabled = busy || GM_info.preview;
  loadButton.disabled = busy || GM_info.preview;
}
async function perform(action) {
  if (busy || GM_info.preview) return;
  busy = true;
  render('处理中…');
  let message = '';
  try {
    message = await action();
  } catch (error) {
    message = error instanceof Error ? error.message : '操作失败，请重试';
  } finally {
    busy = false;
    render(message);
  }
}

// 用户触发取数：先校验响应，再写本地；失败时保留已有内容。
fetchButton.addEventListener('click', () => {
  void perform(async () => {
    if (!API_URL) return '请先配置接口地址';
    const res = await GM_fetch(API_URL, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw Error('接口返回 HTTP ' + res.status);
    const data = await res.json();
    if (!data || typeof data.text !== 'string' || !data.text.trim()) {
      throw Error('接口需要返回非空 text 字符串');
    }
    const next = { schemaVersion: 1, text: data.text.trim().slice(0, 500) };
    GM_setValue('note', next);
    note = next;
    return '本地已更新，尚未保存到云端';
  });
});

// 分开提示本地状态与云端回执，失败不误报“已同步”。
saveButton.addEventListener('click', () => {
  void perform(async () => {
    GM_setValue('note', note);
    try {
      await GM_cloudStorage.setItem('note', note);
    } catch (error) {
      throw Error('本地已更新，云端未确认：' + (error instanceof Error ? error.message : '请重试'));
    }
    return '云端保存成功';
  });
});

// 缺失与读取失败分开处理，不把错误当空数据覆盖本地。
loadButton.addEventListener('click', () => {
  void perform(async () => {
    const remote = await GM_cloudStorage.getItem('note');
    if (remote === null) return '云端暂无记录，保留本地内容';
    if (!validNote(remote)) throw Error('云端数据格式不兼容，保留本地内容');
    GM_setValue('note', remote);
    note = remote;
    return '已读取云端记录并更新本地';
  });
});
render(GM_info.preview ? '预览演示，不访问真实数据' : API_URL ? '可读取接口或云端记录' : '未配置接口；云端操作需要登录');
```

## 9. 常见问题与验收清单

| 现象 | 检查与处理 |
| --- | --- |
| 预览报“预览不访问网络或云端存储” | 用 `GM_info.preview` 分支展示演示数据，跳过请求 |
| “请先登录账号”或“账号已切换” | 登录后刷新或重新打开现有组件，不要通过新建同名组件找回云端数据 |
| 修改 `@name` 后标题没变 | 在编辑器名称输入框修改；注释头不被解析 |
| `headers.get` / `res.blob` 不存在 | 使用普通 headers 对象与 text/json/base64 方法 |
| HTTP 成功但 `json()` 失败 | 检查 Content-Type 和实际正文，可能是 HTML、空响应或无效 JSON |
| 卡片显示“脚本运行出错” | 检查同步异常和未处理的 Promise；错误覆盖层不代表所有任务已自动停止 |
| “脚本未完成初始化” | 检查语法、顶层返回的异步任务与同步耗时；先做简短首屏渲染 |
| 本地或云端超额 | 减少当前组件总数据量；拆键不能绕过总额度 |
| 云端数据被旧设备覆盖 | 当前同键后写覆盖；读后再写不是事务，需设计冲突策略 |
| 图片不显示 | 远程 URL 被拦截，检查允许的 data/blob 图片及 MIME |
| 点击后链接没打开 | 直接在真实事件中调用，避免先 await；检查预览、网址和弹窗限制 |

提交一个脚本前，至少核对：

- 预览不调用网络和云端，不打开网页；重复运行预览不会留下真实数据。
- 未登录、请求失败、空结果、无效 JSON、云端缺失和超额均有可见提示。
- API 数据与旧存储先验证再渲染，外部文本没有直接拼成 HTML。
- 本地保存后刷新可恢复；两个新建实例的数据独立。
- 请求按钮有忙碌状态；读取失败不自动清空数据，重试不会无意重复写业务记录。
- 最小和最大布局下均可操作，键盘可聚焦按钮，长文本不会撑破卡片。
- 修改源码、暂停恢复后不会建立重复轮询；不把页面内定时器当后台服务。

## 10. 交给 AI 的需求模板

复制本节和上面的 API 说明给 AI，再填写需求。只有提供在线地址时，应要求 AI 实际读取文档，不能让它按油猴 API 猜测。

```text
请按这份 xTab 自定义脚本开发文档生成组件。

目标：
数据来源：本地 / 云端 / 真实 HTTPS 接口（附 URL、请求方式、响应样例）
主要操作：
本地保存什么：
云端保存什么、同键覆盖是否可接受：
预览演示数据：
视觉与尺寸：
加载、空数据、未登录和失败提示：

输出一个可直接粘贴的完整 JavaScript 文件。
包含可选 UserScript 注释头、GM_addStyle、DOM、事件和错误处理。
先渲染本地内容，预览跳过网络与云端操作。
只使用本文公开的 API，不引用外部依赖，不使用顶层 await。
先校验响应和存储；本地更新、云端成功与同步失败分别提示。
未提供真实接口时使用明确的演示数据，不编造可用接口。
如需求超出现有能力，先明确指出缺口，不伪造 API。
```

## 11. 本次审阅与确认后的交付范围

### 文档方案

以下是本次整理建议，并非已经确认的新功能需求：

| 方案 | 取舍 |
| --- | --- |
| 只润色原文 | 改动小，但重复内容、错误语义和示例问题仍容易遗漏 |
| **按现有能力重组为可执行参考文档（本稿建议）** | 补齐参数、返回、错误、预览和数据一致性说明，不增加新 API |
| 将脚本升级为小程序平台再编写文档 | 涉及权限、生命周期、路由、后台任务等新设计，超出本次文档优化范围 |

当前官网的“小程序规划”应独立放入规划区，标注未实现、尚无交付承诺，不与可复制的开发规范混排。不要提前承诺兼容策略或新的存储额度。

### 这次修正的关键口径

1. 头部可选且不解析，编辑器名称才决定 `GM_info.name`。
2. 桌面初始化可异步取数，预览必须跳过；8 秒检查与网络超时分开解释。
3. 本地同步 API 没有落盘回执；云端 Promise 成功、失败和超时分别说明。
4. `GMResponse` 与原生 Response 分开，明确二进制与文本读取行为。
5. 云端隔离以组件 ID 为准；同名不共享、读改写不原子、拆键不增加总额度。
6. 示例均处理预览与异常；不再把占位接口写成复制后即可联网的完整示例。
7. 不声称客户端无并发限制等于服务端无限容量，不把编写建议写成已强制执行的限制。

### 确认后实施，不在本轮执行

- 以确认后的正文统一 `native/script-model.js` 中的编辑器开发文档与 AI 复制内容，保持完整 API 约束和可运行示例。
- 同步生成的 `public/itab/chunks/script-model.js`；如需要调整文档展示，沿用现有入口与组件结构。
- 在官网仓库同步 `app/utils/xtabWidgetDoc.ts` 及文档页：统一内容、示例、版本口径，规划内容独立标注。完成时移除审阅稿状态说明，记录实际验证版本，不沿用未经核实的“1.1.4+”。
- 本稿不要求新增 API、改变额度、引入依赖或修改后端协议。若确认时新增功能需求，先补充对应契约与验收项，再实施。
- 验收编辑器悬浮文档与复制文本、官网目录和代码块；验证两个完整示例的预览、桌面本地保存、网络失败与云端读写状态。涉及运行代码的改动执行相关测试与现有必要检查。
- 依照工作区约定只做本地提交；发布与推送另行处理。

### 现状核对依据

本稿核对的是工作区代码，未声称经过线上发布验证：

- [脚本参数与存储校验](../native/script-model.js)、[沙箱 API 实现](../native/script-runner.js)、[组件宿主与预览限制](../native/script-widget.js)。
- [编辑器名称与预览副本](../native/add-dialog.js)、[服务路由与登录要求](../src/widget-service.ts)、[沙箱页面与资源限制](../public/sandbox/widget.html)。
- 相邻官网仓库：`ycwl-home-nuxt/app/utils/xtabWidgetDoc.ts`、`app/pages/products/xtab-widget-doc.vue`。
- 相邻后端仓库：`ycwlsoft-java/xtab/src/main/java/com/ycwlsoft/xtab/` 下的 `controller/XtabScriptController.java`、`service/impl/XtabScriptStorageServiceImpl.java`、`service/impl/XtabProxyServiceImpl.java`。
