# xTab 自定义脚本开发文档

> **状态：待确认稿，2026-12-09。** 本次仅整理文档，不修改运行时、编辑器或官网。确认后再按文末交付范围实施。
>
> 本文根据当前工作区代码核对，不代表线上版本已经具备全部能力。**强制脚本头部、从头部读取名称与说明、`GM_info.description`、`GM_loadLibrary` 和沙箱内置 `Vue` 均为待实现设计**。其中头部必填及取消独立名称输入已由用户明确要求，仍待整份文档确认后实施。旧版文档中的 `GM_getService` 已移除；请勿继续生成该调用。第 1–10 节为拟发布正文，第 11 节为审阅与实施说明。

## 1. 先了解组件

自定义脚本用一个 JavaScript 文件，在 xTab 桌面上绘制一张可交互卡片。HTML、CSS 和逻辑都写在这个文件里；适合计数器、待办、收藏、信息卡片和小型工具。

脚本只在当前组件的独立沙箱中运行。无需写完整 HTML 页面、安装依赖或构建项目；需要在线 JavaScript 库时，使用下文拟新增的 `GM_loadLibrary`。

| 项目 | 当前能力 |
| --- | --- |
| 脚本 | 单文件 JavaScript，非空，最多 50,000 个 JavaScript 字符串长度单位 |
| 脚本元信息（待实现） | 头部必写，`@name` 为名称、`@description` 为说明；脚本编辑器不再提供独立名称或说明输入框 |
| 界面 | 在 `root` 内创建 DOM，使用 `GM_addStyle` 添加样式 |
| Vue 3（待实现） | 沙箱内置完整 Vue 3，支持 `setup() + template`、响应式数据及模板指令，无需登录或下载在线库 |
| 本地数据 | 每个组件实例最多 1 MiB，计入整份桌面快照 4 MiB |
| 云端数据 | 登录后可用，按账号和组件实例隔离，单组件总计 50 MiB |
| 网络 | 登录后通过 `GM_fetch` 请求符合规则的 HTTPS 公网地址 |
| 在线库（待实现） | 登录后通过 `GM_loadLibrary` 引入 HTTPS JavaScript 库，支持桌面与预览 |
| 打开网页 | 通过真实点击或键盘操作调用 `GM_openURL` |
| 生命周期 | 桌面中的卡片存活时运行；关闭页面后不继续后台执行 |
| 预览 | 支持界面和临时本地数据；禁止业务网络请求、云端操作和打开网页；在线库为待实现的例外 |

新增方法实施后，预览仅新增“下载并执行在线库”这一网络能力；`GM_fetch`、云端存储和打开网页仍不可用。需要真实业务数据的库应由脚本在预览中传入演示数据。

容量按序列化后的 UTF-8 字节数计算，1 MiB = 1,048,576 字节。中文、表情的字节数与字符数不同。

### 添加与调试

1. 打开组件库，选择「+ 自定义组件」，类型选择「脚本」。
2. 粘贴完整 JavaScript，并在文件头部填写 `@name` 和 `@description`。脚本模式不再单独填写名称或说明；网址模式保留原有名称输入。
3. 点击「运行预览」，检查布局、按钮和空状态。
4. 调整底部宽、高布局范围，点击「添加到桌面」。
5. 网络和云端功能需要添加到桌面、登录账号后再验证。编辑已有组件时，可以通过运行开关暂停脚本。

预览使用已有组件本地数据的副本；新建组件从空数据开始。预览中的修改不会保存到真实组件，也不会随着「添加到桌面」一并带入。再次运行预览会重新初始化。

## 2. 可直接运行的最小示例

以下计数器不依赖账号或网络，包含必需的脚本名称和说明。数据验证、保存失败提示和预览提示也包含在示例中。头部驱动的编辑流程需待实现后使用，当前版本的运行时还不会解析它。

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

### 必填脚本头部（新规则，待实现）

每份脚本都必须以以下元信息注释块开头，**名称和说明只在这里定义**：

```javascript
// ==UserScript==
// @name 我的组件
// @description 说明这个组件的用途与主要功能
// @version 1.0.0
// @author 作者名称
// ==/UserScript==
```

| 字段 | 是否必填 | 拟定规则 |
| --- | --- | --- |
| `@name` | 是 | 脚本名称，去掉首尾空白后 1–20 个 JavaScript 字符串长度单位，沿用现有名称上限 |
| `@description` | 是 | 脚本说明，去掉首尾空白后 1–200 个 JavaScript 字符串长度单位；200 为本稿建议上限 |
| `@version` | 否 | 脚本版本，建议 `1.0.0` 形式；不控制产品版本或自动更新 |
| `@author` | 否 | 作者名称 |

头部解析与编辑规则：

- 文件开头可有 UTF-8 BOM、空白行；首个非空内容必须是独立一行的 `// ==UserScript==`，并有对应的 `// ==/UserScript==`。兼容 LF 与 CRLF；源码上限包含头部。
- 字段写成 `// @字段名 值`，字段名区分大小写。每个已知字段最多出现一次，`@name` 与 `@description` 必须存在且非空；值限单行，不接受控制字符，不拼接后续注释行作为说明。
- 只解析文件起始的头部块，不从普通注释、字符串或脚本执行结果提取名称。名称与说明按纯文本展示，不执行其中的 HTML。
- 未识别字段保留为注释，不产生行为；`@grant`、`@require`、`@match` 不会授予权限、加载依赖或控制运行范围。
- 「运行预览」「添加到桌面」「保存修改」和正式运行前都使用同一份头部解析结果。缺少头部、缺字段、空值、重复已知字段、未闭合或超长时，明确提示字段与原因，阻止本次预览、保存或执行，不覆盖已有脚本和数据。
- 脚本模式移除独立的名称、说明输入入口。预览标题、桌面组件名称及 `GM_info.name` 使用 `@name`；说明展示及拟新增的 `GM_info.description` 使用 `@description`。如展示元信息摘要，只能是从源码派生的只读内容，不可独立编辑。
- 编辑头部后，下一次运行预览使用新值；成功保存后同步桌面显示和后续运行信息。头部改名不改变组件 ID，不新建组件，也不影响已有本地或云端数据。

为兼容桌面现有数据结构，宿主仍可保存派生的显示字段，但必须在同一次保存中从源码重新生成；它们不是第二个配置来源。与头部冲突时以有效头部为准，不允许外部改名操作单独覆盖脚本名称。修改名称与说明统一打开脚本编辑器，在头部修改。

**旧脚本与导入处理建议：**所有入口遵守同一头部规则，不设置“历史脚本可免填”的运行豁免，也不信任数据中自称旧版的标记。升级不批量覆盖旧源码或删除数据；缺合规头部的已有卡片显示“请补齐脚本名称和说明”，在补齐前不执行。旧名称仅用于辨认待修复卡片与生成编辑草稿，不作为脚本运行时名称来源。

| 来源 | 处理方式 |
| --- | --- |
| 新建或粘贴脚本 | 预览与保存前严格校验，不合规则不创建组件 |
| 编辑已有脚本 | 缺失字段可由现有名称和已有说明生成草稿；预览与保存前必须补齐 |
| 本机升级后的旧组件 | 保留源码、ID、存储、布局；头部不合规时提示修复并停止执行 |
| 完整桌面备份恢复、云同步下载 | 沿用原有数据导入校验，保留旧脚本与数据；恢复后每张卡片执行前再校验头部，不合规的卡片不运行，不因此丢弃其他桌面数据 |
| 单独新增导入一份脚本源码 | 与新建规则相同，不接受无合规头部的源码 |

迁移编辑草稿时，缺少说明就留空并提示补填，不编造业务描述。已有不完整头部只补缺项，不追加重复头部；已有重复字段或结构损坏时提示人工修正，不猜测取值。取消编辑不修改原件，成功保存后保留原组件 ID 和存储。

### 样式与 HTML

- JavaScript 直接写在文件主体中，按严格模式执行。不支持顶层 `await`、静态 `import` 或 `export`。
- CSS 放在 `GM_addStyle(css)` 的字符串中，也可设置元素 `style`。建议以 `#root` 限定选择器。
- HTML 用 `root.innerHTML` 写入静态模板，或用 `document.createElement` 创建。不要添加 `html/head/body`、`script`、`iframe` 等页面或执行容器。
- 来自接口、存储或用户输入的文本用 `textContent` 展示，不直接拼入 `innerHTML`。
- 在线 JavaScript 库统一由 `GM_loadLibrary` 引入（待实现，详见第 6 节）；不自行插入远程 script、用 `GM_fetch` 下载后执行，或使用动态导入。外部 CSS、字体仍不支持。
- 脚本业务代码不直接使用 `eval`、`new Function` 执行字符串。内置库加载器将在当前沙箱内完成库代码执行，不向宿主注入代码。这是脚本编写约束，不能把它理解成每种写法都会被宿主逐项检测。

### 用 Vue 3 编写卡片（新增设计，待实现）

建议把 Vue 3 作为沙箱内置能力，让复杂界面直接使用 Vue 模板。**主页面使用 Vue 3，不代表当前脚本已经可以调用 Vue**：脚本运行在独立 iframe，需要随产品提供一份可在沙箱内运行的本地 Vue 构建；不从父页面读取 Vue、组件、状态或应用实例。

拟定使用方式：

- 脚本开始运行前，沙箱已准备好全局 `Vue` / `window.Vue`，可以直接解构 `createApp`、`ref`、`reactive`、`computed`、`watch` 等公开 API。
- 内置带模板编译器的生产版 `vue.global.prod.js`，支持 JavaScript 字符串形式的 `template`；不能换成缺少编译器的 `vue.runtime.*` 构建。
- 以项目当前锁定的 Vue **3.5.26** 为初始基线，随产品版本统一升级，脚本可用 `Vue.version` 检查版本。无需调用 `GM_loadLibrary` 加载 Vue，无需登录，扩展离线也能使用；网页版需先能加载自身本地资源，不额外承诺网站离线缓存。
- 每张卡片独立 `createApp(...).mount(root)`，各自拥有组件状态。使用内置 Vue 的脚本不要再通过在线库覆盖 `window.Vue`，也不要依赖宿主的 Vue Router、Pinia、UI 库或 CSS。
- 支持 `template`、`setup()`、Options API、组件注册、插槽、`v-if`、`v-for`、`v-model`、`@click` 等常规 Vue 写法。选择器和挂载节点限定在当前沙箱内。
- 第一版仍是单个 JavaScript 文件，不直接接收 `.vue` 单文件、`<script setup>`、TypeScript、JSX、npm 导入或自动构建。CSS 继续使用 `GM_addStyle`，不提供 SFC 的 `<style scoped>` 转换。
- 模板只使用自己编写的静态字符串；远程文本通过 `{{ value }}` 展示。不要把接口返回的 HTML 当作 Vue 模板编译，或直接用 `v-html` 渲染不可信内容。

`setup()` 内可直接调用当前脚本的 GM 方法；模板中要用的状态和方法由 `setup()` 返回。`ref/reactive` 不会自动持久化，保存时使用 `GM_setValue` 等接口，并先转换为符合存储规则的普通 JSON 数据，不能把 ref 或响应式代理直接交给跨窗口调用。

首次挂载应同步完成；网络、云端或额外库的异步操作放在已捕获错误的函数中，不用异步 `setup()` 等待首屏。预览中可正常运行 Vue，但业务数据仍用演示值，遵守 `GM_info.preview` 的限制。

#### Vue 计数器示例（内置 Vue 实现后可用）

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

// 将 Vue 捕获的渲染与生命周期异常交给现有沙箱错误提示。
app.config.errorHandler = (error) => {
  setTimeout(() => { throw error; }, 0);
};
app.mount(root);
```

这里的问候语只是卡片内响应式 UI 示例，不是脚本名称，也不会保存；脚本名称仍只在 `@name` 定义，计数显式保存到组件本地数据。模板更新由 Vue 完成，无需手动拼接 HTML、查询元素或在每次更新时绑定事件。

同一脚本主动替换整个 Vue 应用时，应先 `app.unmount()` 再挂载新的应用，避免重复实例。自己创建的轮询、监听和资源可在 `onUnmounted` 清理。**宿主销毁 iframe 不等同于调用 `app.unmount()`**，不承诺因此触发 Vue 卸载钩子；重要数据应在用户操作时保存，不能等关闭页面才写入。第一版不新增宿主生命周期 API。

### 初始化与重建

先读取本地数据、渲染可用界面、绑定事件，再执行异步操作。异步逻辑放进有错误处理的 `async` 函数。

宿主在初始化消息发出约 8 秒后检查是否收到完成信号。这不是网络超时，也不代表所有异步数据已经加载完毕；不要把死循环或大规模同步计算当作可安全超时终止的任务。

**当前桌面模式允许初始化后异步加载网络或云端数据**，没有“必须点击后才能请求”的限制。应先显示缓存或占位，且用 `GM_info.preview` 跳过预览中的业务请求。拟新增的库加载在预览中可用，详见第 6 节。打开网页则必须由真实用户操作触发。

修改源码、切换运行开关或重新打开桌面会重新执行脚本。内存变量不会自动保留。销毁 iframe 会释放其中的定时器和事件，但脚本自己反复重绘时，仍需避免重复绑定、重复定时器及未释放的 Blob URL。已提交的云端操作可能继续完成，关闭卡片不等于撤销操作。

当前没有公开的生命周期钩子、后台任务、组件间通信或账号信息 API。不要访问 `parent/top`、宿主桥接对象、扩展 API 或自行发送宿主消息。

## 4. API 速查与基础接口

下表中的 `JSONValue` 指 `null`、布尔值、有限数字、字符串，以及由这些值组成的数组和普通对象；调用前还需满足对应存储的大小与字段约束。

| API | 返回值 | 用途 |
| --- | --- | --- |
| `root` | `HTMLElement` | 当前卡片的 `<main id="root">` |
| `Vue`（待实现） | Vue 3 全局对象 | 包含模板编译器，使用 `createApp(...).mount(root)` 编写界面 |
| `GM_addStyle(css)` | `HTMLStyleElement` | 向当前沙箱插入样式 |
| `GM_getValue(key, fallback?)` | 已保存的值，或 fallback | 同步读取本地数据 |
| `GM_setValue(key, value)` | `undefined` | 同步更新沙箱本地数据并通知宿主保存 |
| `GM_deleteValue(key)` | `undefined` | 删除本地键，缺失时无操作 |
| `GM_info` | `{ name, description, preview, data }` | 头部名称与说明、预览标记、初始业务数据；头部解析和 description 待实现 |
| `GM_fetch(url, options?)` | `Promise<GMResponse>` | 服务端 HTTPS 代理请求 |
| `GM_loadLibrary(url)`（待实现） | `Promise<void>` | 加载并执行在线 JavaScript 库，完成后从 `window` 访问库的全局入口 |
| `GM_cloudStorage.getItem(key)` | `Promise<JSONValue>` | 读取云端键，不存在返回 `null` |
| `GM_cloudStorage.setItem(key, value)` | `Promise<void>` | 写入云端键 |
| `GM_cloudStorage.removeItem(key)` | `Promise<void>` | 删除云端键，缺失时无操作 |
| `GM_cloudStorage.keys()` | `Promise<string[]>` | 列出当前组件的云端键 |
| `GM_openURL(url)` | `undefined` | 请求在新标签页打开网页 |

### `root` 与 `GM_addStyle`

`root` 默认占满卡片。样式仅影响当前 iframe，不会给桌面设置主题。`GM_addStyle` 每调用一次都会插入一个新 `style` 元素；不要在每次渲染时重复追加同一份样式。

### `GM_info`

- `name: string`：新规则下为有效头部 `@name` 的解析值；当前代码仍读取旧的独立名称字段，待实现后统一。不合规脚本不会执行，不回退到外部名称。
- `description: string`（待实现）：有效头部 `@description` 的解析值；缺少说明时先修复头部，不注入空说明继续运行。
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

### 在线库 `GM_loadLibrary`（新增设计，待实现）

```typescript
// 类型说明；本方法需在文档确认并完成实现后才能使用。
GM_loadLibrary(url: string): Promise<void>;
```

传入一个完整 HTTPS JavaScript 文件地址。加载器下载、校验并在**当前组件沙箱的全局环境**执行库代码；同步执行成功后 Promise 完成，返回 `undefined`。随后按库的说明访问 `window.库名`，例如 `window.dayjs`。它不是模块导入器，不返回 ESM exports，也不会自动猜测全局变量名。

**本稿采用的设计建议：**复用现有登录代理，桌面和预览都需要登录。预览允许加载库以呈现真实界面，但仍不允许该库通过脚本接口访问真实业务数据。加载的第三方代码与组件代码共用同一沙箱，能操作当前卡片 DOM；它不获得宿主账号令牌、扩展 API 或额外网络权限。

| 项目 | 拟定契约 |
| --- | --- |
| 库格式 | 浏览器经典脚本，支持能挂到 `window` / `globalThis` 的 UMD、IIFE 或独立普通脚本 |
| 不支持的格式 | ESM 的 import/export、需要 require/module/exports 的纯 CommonJS、npm 包名、自动依赖解析 |
| 地址 | 复用 HTTPS 公网规则，最长 2000 字符，无账号密码、空白或控制字符；拒绝 URL 片段 `#...`，不跟随重定向 |
| 请求 | 固定 GET，无请求正文、用户 Cookie、自定义请求头或脚本传入的鉴权信息 |
| 响应 | 必须是 HTTP 2xx、非空文本，Content-Type 去掉参数和首尾空白后，不区分大小写匹配 `text/javascript` 或 `application/javascript`；不执行 HTML、JSON、二进制或缺失 MIME 的响应 |
| 大小与编码 | 单个文件 UTF-8 文本，下载上限 5 MiB；下载文件不计入 50,000 字符的用户脚本限制，也不写入组件存储额度 |
| 下载等待 | 沿用网络代理时限与宿主约 30 秒、沙箱约 32 秒等待；只约束下载，不承诺中断库内同步死循环 |
| 依赖顺序 | 有先后依赖的库依次 `await`；不同 URL 并发调用不保证完成顺序 |
| 生命周期 | 仅缓存到当前 iframe 销毁；修改源码、重开预览或刷新桌面后重新加载，不承诺离线可用 |

库自身如果继续加载分包、Worker、CSS、字体或联网，仍受现有沙箱限制。使用单文件浏览器构建；外部资源需求不由本方法自动补齐。库若依赖当前脚本才有的 `root` 或 GM 函数，应由组件代码显式传参，不把这些能力自动注入库的全局作用域。

Vue 3 拟由产品本地内置，不需要经过在线库加载，也不受在线库需登录的要求影响。第三方 Vue 插件仍需符合本节格式、版本和沙箱约束，加载后按插件说明在挂载前 `app.use(...)` 或注册组件；插件所需样式不会自动下载。

#### 重复调用与失败

- 去掉首尾空白并用 URL 解析器规范化后的完整地址作为本 iframe 的加载标识；查询参数保留，不删除版本参数。
- 同一地址正在加载时共享同一任务；已经成功时再次调用直接完成，不再次下载或执行。不同组件、不同 iframe 独立，不共享全局变量或成功状态。
- 下载、状态码或 MIME 校验失败时拒绝 Promise，且不执行源码；清除该任务后可由用户操作重试，不自动循环重试。
- 语法错误或同步执行错误时拒绝 Promise；保留失败状态，当前 iframe 再次调用同一 URL 仍失败，需重启组件再尝试，以免部分执行后重复注册事件或修改状态。已经产生的全局变量和 DOM 副作用不能自动回滚。
- 完成只表示库文件的同步执行已结束；库自己的异步初始化需要再等待其公开的 ready 接口。后续定时器或异步错误不归属于已经完成的加载 Promise，仍按运行时错误处理。
- 库下载完成前 iframe 已销毁、运行标识或账号已变化时，不执行过期响应。账号切换后重新打开组件。

建议固定库的明确版本和文件路径，不使用 `latest` 地址；不同版本暴露同名全局变量时可能互相覆盖，加载器不替用户处理版本冲突。

#### 使用示例（方法实现后可用）

以下地址和全局变量名是占位示意，使用前替换成真实库的文件地址和入口；未填写时不发请求。预览和桌面使用同样的库加载逻辑，接口失败时保留原生 DOM 提示。

```javascript
// ==UserScript==
// @name 在线库示例
// @description 加载指定的在线库并显示格式化后的演示数据
// ==/UserScript==

const LIBRARY_URL = ''; // 填写固定版本的 HTTPS 浏览器库文件地址。
root.textContent = LIBRARY_URL ? '正在加载组件依赖…' : '请先配置在线库地址';

// 先显示卡片，再异步加载；不要 return 此任务阻塞宿主初始化完成信号。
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

## 7. 打开链接、资源与布局

### 打开链接

使用 `GM_openURL('https://example.com')`，仅支持 HTTP/HTTPS 普通网址，最长 300 字符，不包含账号密码。建议始终给出完整协议。

调用放在真实 `click` 或 `keydown` 事件处理函数中，并在任何 `await` 之前执行。当前手势有效期约 500 毫秒，一次手势只消费一次打开机会，宿主另有约 1 秒间隔保护。初始化调用或人工派发事件不能获得打开权限。

预览中的打开请求会被忽略。`GM_openURL` 返回值不代表新标签页已经打开；浏览器也可能拦截弹窗。不要依赖 `<a target="_blank">` 或 `window.open` 绕过宿主。

### 沙箱内资源

- 使用系统字体、内联 CSS；图片用内联 SVG、data 图片或 Blob URL。在线 JavaScript 库仅经拟新增的 `GM_loadLibrary` 加载；远程字体、远程样式、iframe、Worker 及直接网络连接仍不可用。
- 不使用 `localStorage` 保存业务数据，改用文档列出的存储接口。
- 不把业务接口响应作为代码执行；在线库由内置加载器单独校验和执行。不要把不可信 SVG/HTML 直接拼进 DOM。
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
| 预览报“预览不访问网络或云端存储” | 用 `GM_info.preview` 分支展示演示数据，跳过业务请求；在线库仅经新方法加载 |
| “请先登录账号”或“账号已切换” | 登录后刷新或重新打开现有组件，不要通过新建同名组件找回云端数据 |
| 头部缺失或名称、说明校验失败 | 在文件开头补齐唯一的 `@name` 和 `@description`，满足长度与格式后再预览或保存 |
| 修改 `@name` 后桌面名称没变 | 新规则实施后需保存修改才更新桌面；预览用当前代码，新版本不提供独立改名输入框 |
| `headers.get` / `res.blob` 不存在 | 使用普通 headers 对象与 text/json/base64 方法 |
| HTTP 成功但 `json()` 失败 | 检查 Content-Type 和实际正文，可能是 HTML、空响应或无效 JSON |
| 卡片显示“脚本运行出错” | 检查同步异常和未处理的 Promise；错误覆盖层不代表所有任务已自动停止 |
| “脚本未完成初始化” | 检查语法、顶层返回的异步任务与同步耗时；先做简短首屏渲染 |
| 本地或云端超额 | 减少当前组件总数据量；拆键不能绕过总额度 |
| 云端数据被旧设备覆盖 | 当前同键后写覆盖；读后再写不是事务，需设计冲突策略 |
| 图片不显示 | 远程 URL 被拦截，检查允许的 data/blob 图片及 MIME |
| 点击后链接没打开 | 直接在真实事件中调用，避免先 await；检查预览、网址和弹窗限制 |
| `GM_loadLibrary is not defined` | 新方法尚未实现或当前安装版本不支持；不能靠修改文档让旧版具备该能力 |
| `Vue is not defined` | 当前版本尚未内置沙箱 Vue；主页面使用 Vue 不代表脚本环境提供 Vue |
| Vue 提示没有模板编译器 | 必须使用内置完整构建，不能用 runtime-only 文件覆盖它 |
| 在线库加载失败（新方法实施后） | 检查登录、HTTPS 直达文件地址、JavaScript MIME、文件大小与经典脚本格式 |
| 库加载成功却没有预期对象（新方法实施后） | 核对浏览器构建和库的全局入口名称；加载器不返回模块导出对象 |

提交一个脚本前，至少核对：

- 头部必填规则实施后：新建、预览、编辑保存、新增导入与正式执行使用相同规则；备份和云同步恢复保留数据，不合规卡片不运行；名称和说明只从头部读取，没有第二个输入入口；改名保留实例 ID 与存储。
- 预览不调用 `GM_fetch` 和云端接口，不打开网页；新方法实施后仅允许在线库加载。重复运行预览不会留下真实业务数据。
- 未登录、请求失败、空结果、无效 JSON、云端缺失和超额均有可见提示。
- API 数据与旧存储先验证再渲染，外部文本没有直接拼成 HTML。
- 本地保存后刷新可恢复；两个新建实例的数据独立。
- 请求按钮有忙碌状态；读取失败不自动清空数据，重试不会无意重复写业务记录。
- 最小和最大布局下均可操作，键盘可聚焦按钮，长文本不会撑破卡片。
- 修改源码、暂停恢复后不会建立重复轮询；不把页面内定时器当后台服务。
- 新方法实施后：预览可以加载库并用演示数据渲染，但业务请求仍被拒绝；同 URL 并发及重复调用只执行一次，两个组件的库状态独立。
- 新方法实施后：未登录、下载失败、MIME 错误、库执行错误和缺少预期全局入口都有可见提示；下载失败可重试，执行失败须重启，不执行旧实例返回的源码。
- 内置 Vue 实施后：未登录预览和扩展离线环境仍可运行模板；验证双向绑定、列表和条件渲染、GM 数据保存、实例隔离、主动卸载及 Vue 异常提示。

## 10. 交给 AI 的需求模板

复制本节和上面的 API 说明给 AI，再填写需求。只有提供在线地址时，应要求 AI 实际读取文档，只使用 xTab 明确公开的方法，不猜测 API。

```text
请按这份 xTab 自定义脚本开发文档生成组件。

目标：
脚本名称（写入 @name）：
脚本说明（写入 @description）：
界面写法：内置 Vue 3 的 setup() + template（实现后可用）/ 原生 DOM
数据来源：本地 / 云端 / 真实 HTTPS 接口（附 URL、请求方式、响应样例）
在线库：不需要 / 固定版本的 HTTPS 文件地址、全局入口及调用方式
主要操作：
本地保存什么：
云端保存什么、同键覆盖是否可接受：
预览演示数据：
视觉与尺寸：
加载、空数据、未登录和失败提示：

输出一个可直接粘贴的完整 JavaScript 文件。
必须在文件开头包含 UserScript 注释头，且唯一地填写非空 @name 与 @description。
名称与说明只在头部定义，不生成另一套命名配置；包含 GM_addStyle、DOM、事件和错误处理。
Vue 方式直接使用内置 Vue，不再从在线库下载；用模板指令处理界面，数据显式通过 GM API 保存。
仍输出单个 JavaScript，不输出 .vue、script setup、TypeScript 或 JSX。
先渲染本地内容，预览跳过 GM_fetch 与云端操作；新方法实施后可在预览加载在线库。
只使用当前版本已实现的公开 API，不使用顶层 await。
需要在线库时，仅在 GM_loadLibrary 实现后使用该方法；库加载完成再调用其全局入口。
不得用 script 标签或自行下载后执行替代该方法；只使用适配沙箱的浏览器经典脚本。
先校验响应和存储；本地更新、云端成功与同步失败分别提示。
未提供真实接口时使用明确的演示数据，不编造可用接口。
如需求超出现有能力，先明确指出缺口，不伪造 API。
```

## 11. 本次审阅与确认后的交付范围

### 文档方案

用户已明确要求头部必写，脚本名称和说明写在头部，取消外部独立名称定义；此前还提出在线库方法与 Vue 3 编写方式。本稿据此补充头部解析与历史兼容，建议内置完整 Vue 3，以 `setup() + template` 编写脚本。说明 200 字符上限、历史迁移细则、`GM_info.description`、在线库登录要求等为本稿建议，仍等待整份文档确认后实施。

| 方案 | 取舍 |
| --- | --- |
| 只润色原文 | 改动小，但重复内容、错误语义和示例问题仍容易遗漏 |
| **内置 Vue 3，并提供在线库加载（本稿建议）** | Vue 模板无需登录、可离线运行；额外库按需在线加载，增加一份本地 Vue 资源 |
| 将脚本升级为小程序平台再编写文档 | 涉及权限、生命周期、路由、后台任务等新设计，超出本次文档优化范围 |

当前官网的“小程序规划”应独立放入规划区，标注未实现、尚无交付承诺，不与可复制的开发规范混排。不要提前承诺兼容策略或新的存储额度。

在线库的加载路径建议由宿主复用现有 HTTPS 代理下载，源码只在当前沙箱执行。相较直接放开沙箱联网，这样能继续沿用现有地址、大小、超时与登录校验；相较只预置固定库，又能让用户自行指定在线库地址。代价是首次加载依赖账号和网络，暂不提供匿名加载、ESM 或持久离线缓存。

Vue 接入也可使用在线库方法下载，但会让基础 UI 依赖登录和网络，因此本稿推荐内置；共享主页面 Vue 不符合现有沙箱边界。支持完整 `.vue` 文件需要额外解析、编译与错误定位，本轮先用模板字符串解决 HTML 编写问题。

### 这次修正的关键口径

1. 头部必填，`@name` 与 `@description` 是名称、说明的唯一来源；脚本模式移除外部输入入口，`GM_info` 使用解析后的元信息。
2. 桌面初始化可异步取业务数据，预览必须跳过业务请求；在线库加载作为新增的预览例外。8 秒检查与网络超时分开解释。
3. 本地同步 API 没有落盘回执；云端 Promise 成功、失败和超时分别说明。
4. `GMResponse` 与原生 Response 分开，明确二进制与文本读取行为。
5. 云端隔离以组件 ID 为准；同名不共享、读改写不原子、拆键不增加总额度。
6. 示例均处理预览与异常；不再把占位接口写成复制后即可联网的完整示例。
7. 不声称客户端无并发限制等于服务端无限容量，不把编写建议写成已强制执行的限制。
8. 统一使用 xTab 自定义脚本的产品表述；将“禁止外部依赖”调整为“在线 JavaScript 库经 `GM_loadLibrary` 引入”，并标明该能力尚未实现。
9. 内置 Vue 3 是基础界面能力，在线库加载用于额外依赖；两者分别说明，不让计数器等本地组件依赖账号登录。

### 确认后实施，不在本轮执行

- 以确认后的正文统一 `native/script-model.js` 中的编辑器开发文档与 AI 复制内容，保持完整 API 约束和可运行示例。
- 在 `native/script-model.js` 增加统一头部解析与校验；`native/add-dialog.js` 的脚本模式移除独立名称输入，预览与保存均使用源码元信息，网址模式保留现有表单。脚本的其他改名入口统一转到源码头部编辑，派生展示字段不得成为第二来源；旧脚本按第 3 节形成可取消的迁移草稿。
- 宿主在预览和正式运行前校验头部并传递解析后的名称、说明，runner 扩展 `GM_info.description`。更新模板与完整示例，保证所有新建脚本都有名称和说明；头部变更和派生字段在同一次保存中更新，保持组件 ID、存储与布局不变。桌面恢复/同步保留旧数据，头部不合规卡片显示修复提示且不发送执行请求；不设置历史资格或客户端豁免标记。
- 为沙箱提供项目锁定 Vue 版本的本地 `vue.global.prod.js`，包含运行时与模板编译器，在 runner 和用户脚本执行前加载。纳入现有资源生成与打包链路，确保重建不丢失；随扩展交付，网页版使用本站静态文件。保持父页面与沙箱实例隔离，不新增 Vue 依赖、不暴露宿主应用状态、不开放新的联网权限。
- 运行前校验 Vue 资源加载成功，否则提示运行环境初始化失败，不执行依赖 Vue 的脚本。公开 `Vue` / `window.Vue` 和 `Vue.version`；文档推荐保留 `app.config.errorHandler` 将 Vue 捕获的异常接回现有沙箱提示，并强调异步 GM 错误仍由业务捕获。
- 新增 `GM_loadLibrary`：`native/script-runner.js` 负责注入方法、按 URL 合并任务、响应校验及当前沙箱内的经典脚本全局执行；库顶层 `this` / `globalThis` 语义应与浏览器经典脚本相符，不用改变导出行为的普通函数包装冒充全局执行。
- `native/script-model.js`、`native/script-widget.js`、`native/bridge.js`、`src/widget-service.ts` 增加专用 `library` 请求链路，脚本只提交 URL，宿主固定为 GET 并复核参数。复用 `/xtab/script-fetch` 下载，不新增后端业务接口；预览仅放行此专用请求，不能直接放开预览的 `fetch/cloud`。除请求开始时的账号校验外，回传库源码前再次核对当前账号与会话是否仍匹配请求开始时的会话；沙箱执行前核对运行标识，过期结果不执行。
- 代理返回的源码在宿主只当作数据传递，不能在主页面、后台或宿主全局执行。沙箱维持无同源权限和禁止直连；按第 6 节执行 MIME 与大小校验。下载结果本身不证明库可信，脚本作者应选用可信来源。
- 同步生成的 `public/itab/chunks/script-model.js`、`script-widget.js`、`public/sandbox/runner.js`、沙箱页面与本地 Vue 资源、`public/itab/bridge.js`；如需要调整文档展示，沿用现有入口与组件结构。
- 在官网仓库同步 `app/utils/xtabWidgetDoc.ts` 及文档页：统一内容、示例、版本口径，规划内容独立标注。完成时移除审阅稿状态说明，记录实际验证版本，不沿用未经核实的“1.1.4+”。
- 本稿新增强制头部规则、`GM_info.description`、一个在线库 API 和内置 Vue 全局对象，不改变存储额度、不安装新的产品依赖。派生元信息优先沿用桌面现有可保存结构；如快照校验需要同步调整，按已核实的后端契约处理，不另建名称或说明业务接口。进一步扩展库格式、SFC 编译、CSS 或在线库离线缓存时再补充契约。
- 验收编辑器悬浮文档与复制文本、官网目录和代码块；验证两个完整示例及在线库示意接入真实固定版本库后的行为。新增库加载测试覆盖格式与响应拒绝、登录、预览仅放行库、全局导出、顺序依赖、重复/并发去重、下载重试、执行失败不重试、实例隔离、旧响应失效。验证网页版、Chromium 与 Firefox 的实际沙箱兼容性；不把文档设计等同于发布验证。
- 单独验收 Vue 示例、模板编译、`v-model/v-if/v-for/@click`、响应式更新、未登录与预览、扩展断网重开、两卡片状态隔离、渲染异常提示、主动 `app.unmount()` 与重建。保留原生 DOM 脚本兼容性，确认资源构建后的版本与项目锁定版本一致。
- 验收头部缺失、必填字段缺失/空值/重复/超长、CRLF/BOM、起始位置与未闭合等情况；确保所有脚本名称和说明由同一解析器得到，校验失败保留旧源码、元信息与数据。验证脚本模式无独立名称/说明输入、网址名称不受影响、改名不丢存储、旧脚本迁移取消不落盘及再次编辑不重复添加头部。
- 依照工作区约定只做本地提交；发布与推送另行处理。

### 现状核对依据

本稿核对的是工作区代码，未声称经过线上发布验证：

- [脚本参数与存储校验](../native/script-model.js)、[沙箱 API 实现](../native/script-runner.js)、[组件宿主与预览限制](../native/script-widget.js)。
- [现有编辑表单与预览副本（头部规则实施时需调整）](../native/add-dialog.js)、[服务路由与登录要求](../src/widget-service.ts)、[沙箱页面与资源限制](../public/sandbox/widget.html)。
- 相邻官网仓库：`ycwl-home-nuxt/app/utils/xtabWidgetDoc.ts`、`app/pages/products/xtab-widget-doc.vue`。
- 相邻后端仓库：`ycwlsoft-java/xtab/src/main/java/com/ycwlsoft/xtab/` 下的 `controller/XtabScriptController.java`、`service/impl/XtabScriptStorageServiceImpl.java`、`service/impl/XtabProxyServiceImpl.java`。
- 平台依据：[Chrome 沙箱清单说明](https://developer.chrome.com/docs/extensions/reference/manifest/sandbox)、[在沙箱 iframe 中执行代码](https://developer.chrome.com/docs/extensions/how-to/security/sandboxing-eval)。官方说明沙箱有独立 CSP，不能直接访问扩展 API；本稿据此设计仅在隔离沙箱执行在线库。具体浏览器兼容性仍由实现阶段验证。
- Vue 依据：[免构建与全局版本用法](https://vuejs.org/guide/quick-start)、[构建版本和模板编译器](https://vuejs.org/guide/scaling-up/tooling.html)、[应用挂载与卸载](https://vuejs.org/api/application)。本稿采用完整全局构建及字符串模板，不把 `.vue` 文件编译能力写成现有功能。
