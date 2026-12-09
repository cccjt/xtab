# xTab 脚本组件开发文档

xTab 脚本组件是运行在桌面卡片中的小型应用。一个组件由一个 JavaScript 文件组成，包含脚本信息、界面、样式和交互逻辑。你可以使用纯 JavaScript 操作 DOM，也可以在头部声明使用内置 Vue 3，或自行加载 Vue 3 库。所有写法均可通过 GM API 保存数据、直接请求网络、加载在线库和打开网页。

## 快速开始

1. 打开组件库，选择「+ 自定义组件」，类型选择「脚本」。
2. 粘贴完整脚本，在文件头部填写 `@name` 和 `@description`。
3. 点击「运行预览」，检查界面和交互。
4. 设置卡片的宽、高布局范围，点击「添加到桌面」。
5. 在桌面上验证数据保存；使用云端存储时登录账号。

名称和说明统一在脚本头部定义。修改组件名称或说明时，编辑对应的头部字段并保存。

所有组件使用同一种 JavaScript 源码格式，按需选择界面库。下面两种写法都包含必填头部、本地保存和错误提示，不依赖账号或网络。

### 方式一：内置 Vue 3

在头部添加 `// @require vue3`，运行环境会在执行脚本前准备好内置 Vue 3。脚本通过全局 `Vue` 使用模板、双向绑定和计算属性，自行创建并挂载应用。

```javascript
// ==UserScript==
// @name Vue 计数器
// @description 使用 Vue 模板显示计数，并按组件保存数据
// @version 1.0.0
// @require vue3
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

### 方式二：纯 JavaScript

直接创建元素、绑定事件和更新文本，无需创建 Vue 应用。

```javascript
// ==UserScript==
// @name JavaScript 计数器
// @description 使用原生 DOM 显示计数，并按组件保存数据
// @version 1.0.0
// ==/UserScript==

GM_addStyle(`
  #root { height:100%; padding:16px; overflow:auto; background:#eff6ff; color:#183153; }
  #root .counter { display:grid; gap:12px; }
  #root strong { font-size:32px; }
  #root button { font:inherit; padding:8px; }
  #root button:focus-visible { outline:2px solid #183153; outline-offset:2px; }
`);

const cached = GM_getValue('count', 0);
let count = Number.isSafeInteger(cached) && cached >= 0 ? cached : 0;
const panel = document.createElement('section');
panel.className = 'counter';
const output = document.createElement('strong');
output.setAttribute('aria-live', 'polite');
const button = document.createElement('button');
button.type = 'button';
button.textContent = '+ 1';
const message = document.createElement('small');
message.setAttribute('role', 'status');
message.textContent = GM_info.preview ? '预览数据不会保存到桌面' : '数据属于当前组件';
output.textContent = String(count);
panel.append(output, button, message);
root.append(panel);

// 保存成功后更新界面，同步校验失败时保留当前计数。
button.addEventListener('click', () => {
  try {
    const next = count + 1;
    if (!Number.isSafeInteger(next)) throw Error('计数已达到上限');
    GM_setValue('count', next);
    count = next;
    output.textContent = String(count);
    message.textContent = GM_info.preview ? '仅修改预览数据' : '本地已更新';
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : '保存失败';
  }
});
```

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
| `@name` | 是 | 组件名称，去掉首尾空白后非空，建议简洁易辨认 |
| `@description` | 是 | 组件说明，去掉首尾空白后非空，说明用途与主要功能 |
| `@version` | 否 | 脚本版本，建议使用 `1.0.0` 形式 |
| `@author` | 否 | 作者名称 |
| `@require` | 否 | 填写 `vue3` 时，在脚本执行前加载内置 Vue 3；不填写时不自动加载 Vue |

- 头部以 `// ==UserScript==` 开始，以 `// ==/UserScript==` 结束，两者各占一行。
- 文件开头允许 BOM 和空白行，头部必须位于第一个非空位置。换行支持 LF 和 CRLF。
- 字段名区分大小写，每个已知字段只能出现一次；字段值为单行文本，不含控制字符。
- 名称和说明均不能为空。缺失、重复、格式错误或未闭合的头部会阻止预览、保存和运行。
- `@require vue3` 是可选的内置依赖声明，值区分大小写。其他值会提示无法识别的内置依赖；在线地址通过脚本中的 `GM_loadLibrary(url)` 加载。
- 其他未知字段作为注释保存，不授予权限、不加载依赖，也不控制脚本执行范围。
- 预览标题、桌面名称和 `GM_info.name` 取自 `@name`；组件说明和 `GM_info.description` 取自 `@description`。
- 修改名称和说明不会改变组件实例 ID，也不会改变该组件的数据归属。

## 编写界面

### 文件结构

脚本由头部、样式、界面和业务逻辑组成。源码不设置固定字符数上限；实际可处理的大小取决于浏览器内存、编辑器与保存环境的可用资源。源码保存失败时显示原因并保留已保存版本，不截断源码。大型脚本应按功能组织函数，按需加载额外依赖，避免长时间阻塞界面。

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

Vue 3 有两种加载方式，加载完成后都通过全局 `Vue` 或 `window.Vue` 访问，使用 `Vue.version` 读取版本。

| 加载方式 | 写法 | 何时可用 |
| --- | --- | --- |
| 内置库 | 头部填写 `// @require vue3` | 运行环境加载 Vue 3.5.26 完整全局构建，包含运行时和模板编译器；脚本开始执行时已可用 |
| 自行加载 | 不填写 `@require vue3`，在脚本中调用 `await GM_loadLibrary(url)` | 等待指定 Vue 3 浏览器全局构建执行后可用，版本由该地址决定 |

不声明也不自行加载时，运行环境不提供 `Vue`。两种加载方式择一使用，避免在已创建应用后覆盖全局 Vue。内置库准备失败时显示依赖错误，不执行依赖该库的脚本。

- 使用 `createApp({ setup, template }).mount(root)` 挂载应用。
- 支持 `ref`、`reactive`、`computed`、`watch`、组件、插槽以及 `v-if`、`v-for`、`v-model`、`@click` 等模板语法。
- 声明的内置 Vue 无需登录或在线下载。扩展中可离线使用；网页版需要能够加载站点资源。自行加载的 Vue 遵循在线库的联网规则。
- 每张卡片有独立的 Vue 应用和状态。组件不共享桌面的路由、状态管理、UI 组件库或样式。
- `setup()` 中可以调用 GM API；模板需要的状态和方法应从 `setup()` 返回。
- 响应式状态不会自动持久化。保存时提取普通 JSON 数据，不把 ref 或响应式代理直接交给存储接口。
- 在线 Vue 插件通过 `GM_loadLibrary` 加载，在挂载前按插件说明调用 `app.use()` 或注册组件。插件的额外样式需要自行通过 `GM_addStyle` 提供。

模板可写在 `template` 字符串中，也可先将静态 HTML 写入 `root.innerHTML`，然后使用 Vue 挂载。接口或用户输入的文本用 `{{ value }}` 展示。不要把外部 HTML 编译为模板或直接交给 `v-html`。

### 自行加载 Vue 3

下面的完整脚本没有声明 `@require vue3`。填写固定版本的 `vue.global.prod.js` 地址后即可运行；使用 `template` 或挂载容器中的 HTML 时，应选择包含模板编译器的完整全局构建。`vue.runtime.global.prod.js` 适合使用渲染函数或已编译模板的脚本。

```javascript
// ==UserScript==
// @name 自定义 Vue 计数器
// @description 加载指定版本的 Vue 3 并显示计数器
// ==/UserScript==

const VUE_URL = ''; // 填写固定版本的 Vue 3 完整浏览器全局构建地址。
root.textContent = VUE_URL ? '正在加载 Vue…' : '请先配置 Vue 库地址';

async function initialize() {
  if (!VUE_URL) return;
  try {
    await GM_loadLibrary(VUE_URL);
    const framework = window.Vue;
    if (!framework || !/^3\./.test(framework.version) || typeof framework.createApp !== 'function') {
      throw Error('未找到 Vue 3 全局入口，请检查库文件格式');
    }
    const app = framework.createApp({
      setup() {
        const count = framework.ref(0);
        return { count };
      },
      template: '<button type="button" @click="count++">已点击 {{ count }} 次</button>',
    });
    // 将 Vue 捕获的渲染与生命周期异常交给运行环境显示。
    app.config.errorHandler = (error) => {
      setTimeout(() => { throw error; }, 0);
    };
    app.mount(root);
  } catch (error) {
    root.textContent = '初始化失败：' + (error instanceof Error ? error.message : '请重试');
  }
}
void initialize();
```

Vue 的 ESM、CommonJS 和浏览器全局构建是不同的分发格式。通过 `GM_loadLibrary` 加载时使用向 `window.Vue` 导出的浏览器全局构建；在 IDE 工程中使用构建工具时，可把业务模块编译成普通 JavaScript，并让产物引用内置或自行加载的全局 Vue。开发工具的选择不改变最终提交一个 JavaScript 脚本的方式。参考 [Vue 工具与构建说明](https://vuejs.org/guide/scaling-up/tooling.html)。

### 纯 JavaScript

使用 `document.createElement`、`append`、`addEventListener` 和 `textContent` 等标准 DOM API 构建界面。也可以先将开发者编写的静态 HTML 放入 `root.innerHTML`，再查询元素并绑定事件。

纯 JavaScript 与 Vue 写法使用相同的 `root`、GM API、存储和生命周期。选择一种方式管理同一片 DOM；使用 Vue 时，通过响应式状态更新其挂载区域。纯 JavaScript 中自行维护状态并更新元素，组件不需要调用任何 Vue API。

### 在 IDE 中开发

将完整源码保存为 `.js` 文件，在 IDE 中直接编辑、格式化和调试。必填头部与业务代码保存在同一个文件中；修改后将完整源码放入 xTab 编辑器运行预览，不需要转换为专用组件格式。

本地浏览器预览页需要创建 `root`，提供脚本所用的 GM API 适配器，再按头部声明准备 Vue 并执行脚本。适配器中的测试数据与桌面数据分开；网络仍使用浏览器直连，普通本地网页受 CORS 约束。仅将 `.js` 放入一个空白 HTML 页面，不会自动获得 xTab 的 GM API 或内置库。

使用 Vue 时，本地调试可选开发版全局构建，以便查看警告和 Vue Devtools；版本应与实际使用的内置库或自定义库一致。使用 Vite 等工具组织开发工程时，由工程负责开发环境、依赖处理和调试映射；提交给 xTab 的仍是包含头部的普通 JavaScript，CSS 可通过 `GM_addStyle` 注入，Vue 由头部声明或脚本自行加载。构建时保留头部，不在工程配置中另设组件名称和说明。

最终在 xTab 中运行同一份脚本，检查组件尺寸、预览数据、网络权限和保存行为。本地模拟成功不代表账号云端存储或扩展权限已完成联调。

### 样式与布局

`root` 默认占满卡片。推荐设置 `height:100%`、合适的内边距和 `overflow:auto`，使用 flex、grid、百分比和 `clamp()` 适配用户调整的卡片尺寸。flex 子区域按需设置 `min-width:0`、`min-height:0`，避免内容撑开布局。

CSS 选择器建议以 `#root` 限定范围。使用系统字体；图片可使用内联 SVG、data 图片或 Blob URL。远程图片先通过 `GM_fetch` 获取，再转换为允许的图片地址。外部样式表、远程字体、iframe 和 Worker 不可用。

交互控件使用原生 button、input 等元素，给输入框提供标签并保留焦点样式。长文本可滚动，状态提示使用 `role="status"` 等合适属性。正文默认禁止文本选择，输入框、textarea 和可编辑区域支持文本选择。

## 运行环境与预览

每张卡片在独立沙箱 iframe 中执行。脚本可以操作当前卡片 DOM，但不能访问桌面页面、账号令牌或扩展 API。网络请求与云端存储通过 GM API 完成，不使用原生 fetch、XHR、WebSocket 或 localStorage。

| 能力 | 桌面运行 | 编辑器预览 |
| --- | --- | --- |
| DOM、CSS | 可用 | 可用 |
| Vue 3 | 头部声明或自行加载后可用 | 头部声明或自行加载后可用 |
| 本地存储 | 读写当前组件数据 | 读写临时副本 |
| `GM_fetch` | 可用，无需登录 xTab | 可用，无需登录 xTab |
| `GM_cloudStorage` | 登录后可用 | 不可用 |
| `GM_loadLibrary` | 可用，无需登录 xTab | 可用，无需登录 xTab |
| `GM_openURL` | 用户操作触发 | 不打开网页 |

用 `GM_info.preview` 区分预览和桌面。预览可以请求真实接口和加载在线库，也可以由脚本选择演示数据。预览中的网络请求会真实发送，写入接口也会产生实际业务效果；调试写操作时使用测试接口或显式的用户操作。再次运行预览会重新初始化，本地预览数据不会随「添加到桌面」保存。

### 初始化与生命周期

先读取本地数据、创建界面并绑定事件，再异步加载数据或额外依赖。避免执行长时间同步计算或使用异步 `setup()` 等待首屏。

桌面模式可以在初始化后自动异步取数，不要求先点击。请求期间显示加载状态，失败时保留已有内容并提供重试。

修改源码、切换运行开关或重新打开桌面会重新执行脚本，内存状态随之重置。脚本只在页面中运行，不提供常驻后台任务或跨组件通信。

同一脚本重新创建 Vue 应用前应先调用 `app.unmount()`；自己建立的定时器、监听和 Blob URL 应及时清理。销毁 iframe 不等同于调用 Vue 的 `app.unmount()`，不要依赖关闭页面时触发 `onUnmounted` 来保存数据。已经提交的请求可能继续完成，关闭卡片不会撤销云端写入。

## API 参考

`JSONValue` 表示 `null`、布尔、有限数字、字符串，以及由这些值组成的数组和普通对象。存储接受可完整序列化的 JSON 数据，不按业务字段名过滤内容。

| API | 返回值 | 用途 |
| --- | --- | --- |
| `root` | `HTMLElement` | 卡片根容器 |
| `Vue` | Vue 3 全局对象 | 通过头部声明或自行加载后提供，用于模板与响应式界面 |
| `GM_info` | 元信息对象 | 名称、说明、预览标记与初始数据 |
| `GM_addStyle(css)` | `HTMLStyleElement` | 添加样式 |
| `GM_getValue(key, fallback?)` | 已保存的值或默认值 | 读取本地数据 |
| `GM_setValue(key, value)` | `undefined` | 更新本地数据 |
| `GM_deleteValue(key)` | `undefined` | 删除本地键 |
| `GM_fetch(url, options?)` | `Promise<GMResponse>` | 浏览器直接发起 HTTP/HTTPS 请求 |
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

本地数据按组件实例隔离，适合设置、业务记录和离线缓存。数据随桌面配置保存，登录后可参与桌面同步。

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

- 单组件本地存储和整份桌面快照不设置固定大小额度，实际容量取决于浏览器存储配额、磁盘及内存等可用资源；参与同步时还取决于服务端可用资源。
- JSON 对象字段数、数组项数、嵌套深度及字符串长度不设置额外固定上限。数据仍需能够在当前环境中完成序列化、保存和读取。
- 值不接受函数、undefined、Symbol、BigInt、NaN、Infinity、循环引用或类实例；应先转换为普通 JSON 数据。
- 所有键名和字符串值均按数据保存。保存 HTML、URL 等内容不会执行或打开它们；使用时由脚本决定如何解释，并验证外部输入。
- 同步校验失败时方法抛出异常。后台落盘或桌面同步失败时，由宿主显示保存失败状态，保留已保存的数据，不静默截断或丢弃内容；同步方法没有这一步的完成回执。

读取后先验证数据结构；集中保存相关变更，避免高频重复序列化大型对象。保存成功并不意味着容量无限，接近环境资源上限时应清理不再需要的缓存或分批处理记录。

## 云端存储

`GM_cloudStorage` 需要登录账号，数据按“账号 + 组件实例 ID”隔离，不设置固定的单组件存储额度，实际容量取决于服务端可用资源。同名组件或相同源码创建的组件拥有独立数据；跨设备访问同一份数据需要同步同一个组件实例。

云端存储独立于桌面快照，不随桌面备份导出。本地与云端没有自动数据映射或离线写入队列。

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

- 键为字符串；值必须是纯 JSON，采用与本地存储相同的数据规则，不设置额外的字段数量、嵌套深度或单值大小额度。
- 大型数据建议拆分为独立记录，按需读取，减少整份数据的传输和序列化开销。图片、音视频等附件更适合保存其资源地址。
- `setItem` 和 `removeItem` 成功表示服务端已完成操作。参数错误、未登录、网络失败、超时或资源不足会拒绝 Promise，并提供可用于界面提示的错误信息；资源不足时不部分写入、不截断数据，保留该操作前的已保存内容。
- 同一键的并发写入采用后写覆盖；“读取 → 修改 → 写入”不是事务，不提供自动冲突合并。独立记录可使用独立键减少相互覆盖。
- 超时不代表写入一定未完成，重试前按业务需要重新读取确认。读取失败时保留已有数据，不把失败当作空结果覆盖保存。

界面应明确区分“本地已更新”“云端保存成功”和“同步失败”。删除卡片不等于调用 `removeItem`，不要假设云端键会自动清理。

## 网络请求

### `GM_fetch(url, options?)`

由浏览器直接向目标地址发送请求，无需登录 xTab，不经过 xTab 服务端代理。支持 HTTP/HTTPS 公网接口、localhost 和局域网地址，不设置域名白名单、请求次数、并发数、URL 长度或请求与响应体大小的固定额度。

请求由宿主的 GM 网络通道执行，脚本无需接触扩展 API。扩展版在浏览器授予对应站点访问权限后可跨域请求；网页版通过浏览器 Fetch 请求，目标接口需要满足 CORS。HTTPS 页面请求 HTTP、访问本机或局域网、TLS 证书和站点权限等仍由浏览器决定。参考 [Chrome 扩展跨域请求](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests)与 [Fetch 使用说明](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch)。

```typescript
// 接口类型说明
GM_fetch(url: string, options?: {
  method?: string;
  headers?: Headers | Record<string, string> | [string, string][];
  body?: string | URLSearchParams | FormData | Blob | ArrayBuffer | ArrayBufferView | null;
  credentials?: 'omit' | 'same-origin' | 'include';
  mode?: 'cors' | 'same-origin' | 'no-cors';
  redirect?: 'follow' | 'error' | 'manual';
  cache?: RequestCache;
  signal?: AbortSignal;
  timeout?: number;
}): Promise<GMResponse>;
```

| 参数 | 规则 |
| --- | --- |
| `url` | 完整 HTTP/HTTPS 地址；查询参数可使用 URL 和 URLSearchParams 构造；鉴权通过请求头或接口参数传递 |
| `method` | 默认 GET，接受浏览器 Fetch 支持的 HTTP 方法，例如 GET、POST、PUT、PATCH、DELETE、HEAD、OPTIONS；GET/HEAD 不传 body |
| `headers` | 支持 Headers、普通对象或键值对数组，可传 Authorization、X-API-Key 等自定义头；浏览器管理的 Cookie、Host 等请求头遵循浏览器规则 |
| `body` | 支持文本、URLSearchParams、FormData、Blob、ArrayBuffer 和类型化数组等二进制视图；JSON 对象需自行序列化并设置 Content-Type |
| `credentials` | 默认 omit；include 请求携带目标站点可用的浏览器凭据，仍受 Cookie 属性、浏览器隐私策略和 CORS 约束；same-origin 以实际发送请求的宿主来源为准 |
| `mode` | 默认 cors；同浏览器 Fetch 语义。no-cors 不会使响应正文变得可读，也不能绕过浏览器对方法与请求头的要求 |
| `redirect` | 默认 follow，跟随浏览器允许的重定向；error 遇到重定向拒绝；manual 按浏览器语义返回响应，跨源重定向的状态与头部可能不可读 |
| `cache` | 浏览器 Fetch 缓存策略，默认 default；缓存行为受浏览器与响应头影响 |
| `signal` | AbortSignal，可通过 AbortController 主动取消请求 |
| `timeout` | 非负有限数值，单位毫秒；默认 0，表示不设置额外超时；浏览器、网络或目标服务仍可能中断请求 |

鉴权信息由脚本显式提供，GM API 不自动附加 xTab 的账号令牌。使用 FormData 时由浏览器生成带 boundary 的 Content-Type，不要自行写死该请求头。用户名和密码不要放在请求 URL 中。

`GM_fetch` 在响应正文完整接收后返回。`signal` 与 `timeout` 覆盖连接、重定向和接收正文的整个过程；调用前已取消的 signal 会立即拒绝，完成后的取消不改变已返回结果。正文缓存在内存中，不提供流式读取；大文件处理需要考虑当前环境的内存和磁盘资源。

### `GMResponse`

| 成员 | 类型 | 说明 |
| --- | --- | --- |
| `status` | `number` | HTTP 状态码；浏览器不透明响应为 0 |
| `statusText` | `string` | HTTP 状态文本，可能为空 |
| `ok` | `boolean` | 状态码为 2xx 时为 true |
| `url` | `string` | 最终响应地址；浏览器不可读时为空 |
| `redirected` | `boolean` | 是否经历重定向 |
| `type` | `string` | 浏览器响应类型，如 basic、cors、opaque、opaqueredirect |
| `headers` | 普通对象 | 浏览器允许读取的响应头，小写键名，不按应用白名单筛选 |
| `text()` | `Promise<string>` | 将正文按 UTF-8 解码 |
| `json()` | `Promise<JSONValue>` | 将正文解析为 JSON；空正文或无效 JSON 时拒绝 |
| `base64()` | `Promise<string>` | 正文字节的 Base64，不含 data 前缀，适用于文本和二进制 |
| `blob()` | `Promise<Blob>` | 以响应 Content-Type 构造 Blob |
| `arrayBuffer()` | `Promise<ArrayBuffer>` | 返回正文字节的副本 |

`headers` 使用 `res.headers['content-type']` 读取，不是原生 Headers 对象。正文方法允许重复调用，读取同一份已接收字节，不根据 MIME 决定能否读取。图片可在检查 MIME 后通过 `blob()` 创建 Blob URL，使用完毕调用 `URL.revokeObjectURL` 释放。

网页跨域请求只能读取目标站点通过 CORS 暴露的响应头。opaque 或 opaqueredirect 响应不暴露状态、响应头和正文：可读字节为空，`text()`、`base64()` 返回空字符串，`blob()`、`arrayBuffer()` 返回空内容，`json()` 拒绝。

HTTP 404、500 等响应正常返回，需要通过 `res.ok` 判断。参数、权限、CORS、网络等错误会拒绝 Promise；主动取消使用 `AbortError`，超时使用 `TimeoutError`，可通过错误的 `name` 区分。成功状态也不保证正文是有效 JSON。

以下片段要求接口返回 `{ "text": "内容" }`。填写真实地址后调用 `loadText()`；地址为空时展示演示数据，配置地址后桌面与预览都会请求接口。

```javascript
const API_URL = '';
async function loadText() {
  if (!API_URL) {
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

### 鉴权、提交与取消

下面的函数展示 JSON 提交、自定义请求头、调用方取消以及自定义超时。由调用方传入接口地址、凭据、数据和状态回调；界面可通过 `controller.abort()` 取消尚未完成的请求。

```javascript
const controller = new AbortController();

async function submitRecord(url, token, record, signal, showStatus) {
  showStatus('正在提交…');
  try {
    const res = await GM_fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify(record),
      signal,
      timeout: 30000, // 此业务自行选择 30 秒，也可使用默认值 0。
    });
    if (!res.ok) throw Error('HTTP ' + res.status);
    showStatus('提交成功');
    return true;
  } catch (error) {
    const reason = error?.name === 'AbortError' ? '请求已取消'
      : error?.name === 'TimeoutError' ? '请求超时'
      : error instanceof Error ? error.message : '请重试';
    showStatus('提交未确认：' + reason);
    return false;
  }
}
// 在提交事件中传入 controller.signal；再次提交时创建新的 AbortController。
// 在取消事件中调用 controller.abort()。
```

取消或超时只表示客户端停止等待，目标服务可能已完成写入。提交类接口应按业务采用幂等键或查询结果，再决定是否重试。

## 在线库

### `GM_loadLibrary(url)`

接收完整 HTTP/HTTPS JavaScript 文件地址，返回 `Promise<void>`。由浏览器直接下载，并在当前沙箱全局环境执行成功后，按库的文档访问 `window.库名`。返回值不包含模块导出。

桌面与预览均可使用，无需登录 xTab。下载采用与 `GM_fetch` 相同的浏览器直连通道、站点权限及 CORS 规则。此方法可以加载 Vue 3 或其他浏览器库；头部已声明 `@require vue3` 时，直接使用内置 Vue 即可。在线库与当前组件共用沙箱和 DOM，不获得扩展 API、账号令牌或额外联网权限。

GM 方法提供给用户脚本，不会自动成为在线库可访问的全局变量。库需要存储或请求能力时，应通过其参数或回调显式传入对应 GM 方法，不依赖 `window.GM_fetch` 等入口。经回调调用的 API 具有与脚本直接调用相同的行为。

| 项目 | 规则 |
| --- | --- |
| 格式 | 浏览器经典脚本，支持挂到 window/globalThis 的 UMD、IIFE 或独立普通脚本 |
| 地址 | HTTP/HTTPS 地址，建议固定版本的 HTTPS 地址；跟随浏览器允许的重定向 |
| 请求 | GET，不传正文与自定义请求头，credentials 为 omit |
| 响应 | HTTP 2xx、可读取的非空 UTF-8 JavaScript 文本；响应头不要求特定 MIME 白名单 |
| 大小与等待 | 不设置固定文件大小或额外下载超时，受浏览器、网络和可用内存影响 |
| 导出 | 从库声明的全局入口读取，不自动推断变量名 |

不支持 ESM import/export、纯 CommonJS、npm 包名、自动依赖解析或自动下载分包、CSS、字体、Worker。使用固定版本的浏览器单文件构建，并确认其功能符合沙箱限制。

### 加载顺序与缓存

- 有依赖关系的库按顺序 `await`；不同地址的并发调用不保证完成顺序。
- 相同规范化 URL 在同一 iframe 内共享加载任务。加载成功后再次调用直接完成，不重复下载或执行；查询参数保留，URL 片段不参与下载及缓存键。
- 缓存仅属于当前 iframe，不跨组件共享。刷新、重开预览或重建组件后重新加载，在线库不保证离线可用。
- 下载失败、状态码非 2xx 或正文为空时不会执行代码，可以再次调用重试。
- 语法或同步执行错误会拒绝 Promise，同一 iframe 内该地址保持失败状态，需要重启组件后再尝试。部分执行产生的副作用无法回滚。
- Promise 完成表示库的同步代码已执行，库自己的异步初始化仍需等待其 ready 接口。
- 组件销毁后，不执行过期下载结果。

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

在真实的 `click` 或 `keydown` 事件处理函数中调用，打开一个普通 HTTP/HTTPS 网页。使用完整地址，不设置额外的 URL 长度上限。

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

应在事件处理函数中、任何 `await` 之前调用，以保留浏览器的用户激活状态。初始化和人工派发事件不能获得真实的用户激活状态，打开行为遵循浏览器弹窗策略。

预览不会打开网页。返回 `undefined` 不代表新标签页已成功打开，浏览器可能拦截弹窗。

## 错误处理与调试

同步存储等操作使用 `try/catch`，异步请求使用 `await` 和 `try/catch`。向用户提供可见的失败状态，不能只在控制台记录业务错误。Vue 的渲染与生命周期异常可通过 `app.config.errorHandler` 统一处理，参考快速开始示例。

| 问题 | 检查方式 |
| --- | --- |
| 头部校验失败 | 检查起始位置、结束标记、必填字段和重复字段 |
| 脚本未完成初始化 | 检查同步计算、循环及初始化阶段返回的耗时 Promise，先渲染首屏 |
| Vue is not defined | 检查是否在头部声明 `@require vue3`，或是否已等待自定义 Vue 库加载完成 |
| 网络请求失败 | 检查地址、站点权限、目标服务、浏览器 CORS 或本地网络策略，以及取消和超时状态 |
| 预览中出现真实业务数据变化 | 检查是否调用了写入接口，按业务选择测试地址、演示数据或用户确认后提交 |
| 云端存储失败 | 检查桌面登录状态、账号、网络及服务端错误；预览中使用本地副本或演示数据 |
| HTTP 成功但 JSON 解析失败 | 检查响应正文、Content-Type，以及空正文或 HTML 响应 |
| 源码或数据保存失败 | 查看浏览器、磁盘或服务端资源错误；保留当前编辑内容，清理缓存或分批处理后重试 |
| 云端数据被覆盖 | 检查同键多设备写入，按业务设计覆盖或合并策略 |
| 库文件无法加载 | 检查地址、站点权限或 CORS、状态码、返回内容与浏览器构建格式 |
| 库加载后找不到对象 | 核对库声明的全局入口和异步初始化步骤 |
| 图片未显示 | 检查 data/blob 地址、图片格式和 MIME |
| 点击后没有打开网页 | 检查真实用户事件、调用时机、网址、预览状态与弹窗限制 |

### 自测要点

- 头部完整，预览标题、桌面名称和脚本元信息一致。
- 内置 Vue、自行加载 Vue 或纯 JavaScript 写法独立可运行，不依赖桌面页面中的变量或 UI 组件。
- 使用内置 Vue 的脚本包含 `@require vue3`；自行加载的脚本等待库准备完成，纯 JavaScript 脚本无需 Vue。
- 预览的真实请求或演示数据符合预期，本地修改不会写入桌面组件。
- 网络和在线库在未登录 xTab 时可用；使用云端存储时有未登录提示。
- 加载中、空数据、取消、超时、网络失败和存储失败都有明确提示。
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
界面写法（纯 JavaScript / 头部声明内置 Vue 3 / 自行加载 Vue 3）：
数据来源及接口响应样例：
请求方法、鉴权、正文格式与超时策略：
本地存储内容：
云端存储内容及覆盖规则：
在线库地址与全局入口（如需要）：
预览使用真实请求还是演示数据：
加载、空结果、取消和失败提示（云端存储另需未登录提示）：

编写要求：
1. 文件头部必须包含唯一、非空的 @name 和 @description，名称与说明只在头部定义。
2. 所有写法均提交 JavaScript。使用内置 Vue 3 时在头部添加 @require vue3；自行加载 Vue 3 时通过 GM_loadLibrary 等待浏览器全局构建执行完成；纯 JavaScript 无需声明 Vue。
3. 只输出一个 JavaScript 文件，不输出 .vue、TypeScript 或 JSX，不使用顶层 await。
4. 先渲染本地内容；预览可用 GM_fetch 和 GM_loadLibrary，真实请求会产生实际效果；预览不使用云端存储或打开网页。
5. 网络通过 GM_fetch 从浏览器直连，无需登录 xTab；在线库通过 GM_loadLibrary 加载后再使用其全局入口。
6. 只使用文档列出的 API，网络与存储操作处理异常，数据写入前转换为普通 JSON；不添加固定源码长度或存储额度。
7. 校验接口和存储数据；明确区分本地更新、云端成功与同步失败。
8. 缺少真实接口时使用演示数据，不编造接口或运行环境能力。
```
