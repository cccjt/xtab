/* xTab 组件开发文档数据：由 home 的 xtabWidgetDoc.ts 转为浏览器可直接读取的纯 JS 数据，内容保持一致。 */
window.XTAB_WIDGET_DOC = [
  {
    id: 'purpose',
    title: '1. 脚本的用途与呈现效果',
    blocks: [
      {
        type: 'p',
        text: 'xTab 自定义脚本用于在新标签页桌面中添加一个独立、可交互的组件。用户添加脚本后，首先看到网格中的卡片；需要更多信息或设置时，点击卡片进入详情弹窗。脚本负责业务数据、卡片内容和详情正文，宿主负责桌面布局及弹窗外壳。',
      },
      {
        type: 'table',
        head: ['位置', '预期效果（以天气为例）'],
        rows: [
          ['桌面卡片', '紧凑摘要：城市、温度、天气状况、更新状态。可快速获取核心信息，点击卡片进入详情视图。'],
          ['详情弹窗', '覆盖桌面的更大区域：详细指标、更新时间、单位或城市设置、手动刷新。详情以独立弹窗呈现，而非在卡片内嵌小弹窗。'],
          ['返回卡片', '显示详情中修改后的状态，例如新温度单位；关闭详情不重新执行脚本，也不额外请求天气。'],
        ],
      },
      {
        type: 'h3',
        text: '卡片的展示规范',
      },
      {
        type: 'list',
        items: [
          '卡片宽、高各至少 2 格，可为 2×2、3×2、4×2、2×3、2×4、3×3、3×4、4×3、4×4 或更大。格数是桌面布局单位，不代表固定像素；用户还可调整单格大小和间距。',
          'root 的实际可用宽高由宿主实时更新。脚本应铺满 root，使用 flex/grid 进行自然排列与换行；不固定卡片像素宽高，不针对每种格数组合编写模板，也不依赖内容撑开宿主尺寸。',
          '小尺寸卡片保留核心指标，更多内容置于详情视图。字号与间距可同时参考容器宽、高（container-type:size + cqw/cqh）；长文字换行或省略，必要时内部滚动。',
          '连续调整尺寸只重新排版。Canvas/图表使用 ResizeObserver 重绘，不重新创建 Vue 应用、重新注册 GM_poll 或请求数据。应覆盖宽扁、窄高、长文本以及加载与失败状态。',
        ],
      },
      {
        type: 'h3',
        text: '点击卡片 → 打开详情 → 返回卡片',
      },
      {
        type: 'list',
        ordered: true,
        items: [
          '脚本先渲染 card 视图。在卡片点击事件中调用 GM_openDetail()；宿主不会根据 HTML 自动推断详情入口。整卡可用 button，若内部还有按钮或链接，应拆成独立控件，避免嵌套 button 或事件冒泡重复触发。',
          '宿主提供桌面级遮罩、标题（默认来自 @name）、关闭按钮和响应式弹窗尺寸，并把当前视图切为 detail。脚本通过 GM_onViewChange(view) 切换 root 内的正文，按新的容器尺寸布局；无需自行创建 fixed 遮罩或访问父页面。',
          '用户点击宿主关闭按钮/遮罩、按 Esc，或脚本调用 GM_closeDetail() 后回到 card。内层弹窗优先处理 Esc，宿主负责恢复焦点。两个方法均返回 Promise，失败应显示提示。',
          '卡片与详情共用同一脚本实例、内存状态和缓存任务。详情中的修改应立即反映到卡片；只切换内容，不再次执行初始化。需跨刷新保存的业务状态仍通过存储方法显式保存。',
        ],
      },
      {
        type: 'p',
        text: '详情外壳由宿主适配：窄屏（≤720px）自动全屏显示，桌面端标题栏提供全屏按钮；脚本只按容器尺寸自适应，不应创建 fixed 遮罩、固定像素宽高或依赖特定屏幕尺寸。',
      },
      {
        type: 'p',
        text: '编写界面前，应先确定组件的核心摘要、详情内容、用户操作与数据来源。加载、空数据与错误应可见；刷新失败保留已有内容。桌面拖动、右键菜单和尺寸调整由宿主管理，脚本只处理自身交互。',
      },
    ],
  },
  {
    id: 'header',
    title: '2. 脚本格式与开发规范',
    blocks: [
      {
        type: 'p',
        text: '提交一个普通 JavaScript 文件，界面挂载到 root。头部位于源码开头，@name、@description 行必须存在且只写一次，值可以为空；名称和说明不在别处定义。',
      },
      {
        type: 'code',
        text: `// ==UserScript==
// @name 天气
// @description 显示天气，点击查看详情
// @version 1.0.0
// @author 作者
// @require vue3
// ==/UserScript==`,
      },
      {
        type: 'p',
        text: '@version、@author、@require 均可省略。@require vue3 提供 Vue 3.5.26 完整全局构建（含模板编译器），直接使用 Vue.createApp；如不使用 Vue，可移除该行。异步初始化放在 async 函数中；不支持直接运行 .vue、TypeScript、JSX、静态 import/export 或顶层 await。',
      },
      {
        type: 'p',
        text: '各组件的 DOM 与数据独立。源码与存储不设额外固定容量额度，受实际可用资源影响；通过 GM 方法访问网络和存储，不可访问外层桌面、账号令牌或扩展 API。',
      },
      {
        type: 'p',
        text: '执行时 root 和头部声明的库已就绪；每次运行只挂载一次界面。Vue 的 GM_info.view 不是响应式变量，使用 ref 接收 GM_onViewChange 的通知。正文中的外部数据用 Vue 插值或 textContent，不应直接拼入 HTML。',
      },
      {
        type: 'p',
        text: '修改业务数据时及时保存，不等待销毁回调。GM_onDispose 用于同步卸载应用、停止自建任务和取消观察器；关闭详情不触发销毁，删除、停用、重新运行或结束预览才清理实例。浏览器强制结束时不保证清理回调执行。',
      },
    ],
  },
  {
    id: 'api',
    title: '3. 内置对象与 GM 方法',
    blocks: [
      {
        type: 'table',
        head: ['对象 / 方法', '用法'],
        rows: [
          ['root', '界面根元素，宽高由宿主实时提供。'],
          ['GM_info', '只读：name、description、preview、view（card/detail）、data（初始业务数据副本）。'],
          ['GM_addStyle(css)', '插入 CSS，返回 style 元素。'],
          ['GM_openDetail() / GM_closeDetail()', '返回 Promise<void>；打开详情 / 回到卡片。'],
          ['GM_onViewChange(fn)', '视图变化后调用 fn(view)，注册时不触发；返回取消监听函数。'],
          ['GM_onDispose(fn)', '销毁前执行同步清理，返回取消注册函数；适合 app.unmount()、断开观察器。'],
          [
            'GM_user()',
            '返回 Promise<{id, name, avatar} | null>；读取当前 xTab 账号，与备忘录共用登录态。访客返回 null；avatar 是可直接用于 img src 的图片地址；不返回令牌、手机号等敏感字段。',
          ],
          ['GM_openAccount()', '返回 Promise<void>；打开 xTab 登录/账号面板，用于 GM_user() 返回 null 时引导登录。'],
          [
            'GM_openURL(url, options?)',
            '在真实点击或键盘事件中打开 HTTP/HTTPS 地址；返回 undefined，预览不打开。options.newTab 默认 true（新标签页），传 false 在当前标签页打开。',
          ],
          ['GM_fetch(url, options?)', '返回 Promise<GMResponse>；浏览器直连 HTTP/HTTPS，不需要登录，不走服务端代理。'],
          [
            'GM_loadLibrary(url)',
            '返回 Promise<void>；加载全局 JS 库（UMD/IIFE），await 后使用 window 上的导出。同一 URL 合并加载并只执行一次。',
          ],
        ],
      },
      {
        type: 'code',
        title: '读取当前账号（放在 async 函数中）',
        text: `const user = await GM_user();
if (!user) {
  GM_openAccount();
  return;
}
root.textContent = user.name;`,
      },
      {
        type: 'p',
        text: 'GM_user 只用于展示身份和判断是否登录；返回的 id、name、avatar 不是鉴权凭据，不能替代业务自身的服务端鉴权。需要保护的数据请使用自己的后端鉴权，请勿将 xTab 令牌、手机号或其他账号字段提供给第三方。',
      },
      {
        type: 'p',
        text: 'GM_fetch 选项：method 默认 GET；headers 接受 Headers、键值对或对象；body 接受字符串、URLSearchParams、FormData、Blob、ArrayBuffer 或二进制视图；credentials 默认 omit；mode/redirect/cache 默认 cors/follow/default；signal 用于取消，timeout 为毫秒（默认 0）。GET/HEAD 不传 body，JSON 自行序列化。扩展请求遵循站点权限，网页版遵循 CORS。',
      },
      {
        type: 'p',
        text: '响应包含 status、statusText、ok、url、redirected、type、headers（小写键对象），以及可重复调用的 text()/json()/base64()/blob()/arrayBuffer()。完整正文接收后返回；HTTP 错误检查 ok，网络错误拒绝 Promise，取消/超时分别为 AbortError/TimeoutError。',
      },
      {
        type: 'p',
        text: '可直接使用 HTTP/HTTPS 图片和字体，仍遵循浏览器资源策略。样式用 GM_addStyle；远程 CSS 先用 GM_fetch 读取再注入，CSS 内相对资源地址需改为绝对地址。外部脚本通过 GM_loadLibrary 加载。',
      },
      {
        type: 'code',
        title: '加载远程样式（放在 async 函数中）',
        text: `const response = await GM_fetch(cssUrl);
if (!response.ok) throw Error('样式加载失败');
GM_addStyle(await response.text());`,
      },
      {
        type: 'p',
        text: '预览支持真实网络、在线库、Vue 和详情；本地/云端存储共用临时副本，轮询缓存也是临时的。网络写请求仍会真实执行。停用、删除或重新运行时执行清理；调整尺寸和关闭详情不销毁组件。',
      },
    ],
  },
  {
    id: 'storage',
    title: '4. 本地与云端存储',
    blocks: [
      {
        type: 'p',
        text: 'GM_storage 始终读写本地。推荐 GM_cloudStorage 保存偏好：已登录立即同步云端，未登录使用同一份本地存储；云端请求失败会报错，不转写本地。登录后不会自动上传访客数据。两者按组件实例隔离，接口相同：',
      },
      {
        type: 'table',
        head: ['方法', '返回值 / 行为'],
        rows: [
          ['getItem(key)', 'Promise<JSONValue>；缺失返回 null，读取结果是副本。'],
          ['setItem(key, value)', 'Promise<void>；成功表示存储已确认，同键覆盖。'],
          ['removeItem(key)', 'Promise<void>；删除键。'],
          ['keys()', 'Promise<string[]>；列出键。'],
          [
            'onChange(fn)',
            '同步返回取消监听函数。fn({key, remote})：本实例写入 remote=false，外部变更为 true；key=null 时重新读取所需数据。',
          ],
        ],
      },
      {
        type: 'p',
        text: 'key 为字符串，value 为普通 JSON，不可传入函数、循环引用、BigInt 或 Vue 响应式代理。监听注册时不回调；账号切换及重连可能触发整批刷新。异步操作应使用 await/try-catch，失败保留原显示数据，业务修改时及时保存。',
      },
      {
        type: 'code',
        text: `const city = await GM_cloudStorage.getItem('city') ?? '杭州';
await GM_cloudStorage.setItem('city', city);`,
      },
      {
        type: 'p',
        text: '存储中的值不会自动成为响应式对象。需要接收其他页面或设备更新时，应先注册 onChange，再读取初始值；收到所需 key 或 key=null 后重新读取并更新界面。remote 只区分通知来源，不保证逐条补发历史操作；异步重读需避免旧结果覆盖新结果。',
      },
    ],
  },
  {
    id: 'poll',
    title: '5. GM_poll：定时请求与缓存',
    blocks: [
      {
        type: 'p',
        text: '天气等数据不应每次显示卡片或打开详情都请求接口。GM_poll(options) 把取数函数交给框架统一调度，返回 { refresh, stop }；框架负责本地缓存、到期检查、失败重试和重开恢复，脚本负责请求、数据校验及渲染。',
      },
      {
        type: 'table',
        head: ['参数', '说明'],
        rows: [
          ['key', '本组件缓存标识；城市、单位或数据结构改变时使用新 key。'],
          ['interval / retryInterval', '正数毫秒；更新间隔 / 失败重试间隔，后者默认等于 interval。'],
          ['load({ signal })', '必填异步函数，返回普通 JSON；GM_fetch 传入 signal。'],
          ['onData(data, info)', '必填；展示数据。info：updatedAt（毫秒时间戳）、fromCache、stale。'],
          ['onError(error)', '可选；读取、请求或缓存写入失败时调用，旧缓存保留。'],
        ],
      },
      {
        type: 'p',
        text: '框架统一调度并持久化数据和绝对到期时间。先显示缓存，到期再请求；浏览器重开后不会重置计时；过期仅补充一次，关闭期间不执行。失败按 retryInterval 重试；打开详情、读取缓存和调整尺寸不触发额外请求。',
      },
      {
        type: 'p',
        text: 'refresh() 返回 Promise<void>，未到期使用缓存；refresh({force:true}) 强制请求，失败需 catch。stop() 取消任务和请求、保留缓存，旧句柄不可重新启动。同实例同 key 共用任务和请求，重复注册不替换回调；更换城市时应先 stop，再使用新 key 注册。',
      },
      {
        type: 'table',
        head: ['时机', '发生什么'],
        rows: [
          ['首次运行，无缓存', '执行 load；成功持久化后调用 onData。'],
          ['存在有效缓存', '立即 onData 显示缓存，剩余有效期结束后才执行 load。'],
          ['缓存已过期', '先显示旧缓存（stale=true），到期更新；如果处于失败重试等待，则等重试时间到达。'],
          ['请求或写缓存失败', '调用 onError，保留旧数据和原成功时间，到 retryInterval 后重试。'],
          ['重开浏览器', '按保存的系统时间判断：例如 10:00 成功、间隔两小时，11:30 重开只等到 12:00；13:00 重开立即更新一次。'],
        ],
      },
      {
        type: 'p',
        text: 'interval/retryInterval 单位均为毫秒，必须为正有限数。缓存按“组件实例 + key”隔离，updatedAt 为上次成功时间。框架保留绝对 nextRunAt，不以页面启动时间重新倒计时；成功保存后才通知新数据。浏览器关闭时不后台运行，跨标签页不保证请求合并。',
      },
      {
        type: 'p',
        text: '普通 refresh() 遵循缓存和重试时间；强制 refresh({force:true}) 才忽略等待。有进行中的请求时共用请求，手动调用失败会拒绝 Promise，调用方需 catch。stop() 可重复调用，旧句柄随后 refresh 会拒绝为 AbortError；需要重新运行时重新注册。',
      },
      {
        type: 'h3',
        text: '可直接运行的纯 JavaScript 示例',
      },
      {
        type: 'p',
        text: '请先填写真实天气接口，约定返回摄氏温度 {"temp":26,"condition":"多云"}。“刷新”在有效期内使用缓存，“强制刷新”立即请求；未配置接口时不发送请求。',
      },
      {
        type: 'code',
        text: `// ==UserScript==
// @name 定时天气
// @description 优先显示本地缓存，到期更新天气
// ==/UserScript==
const WEATHER_URL = ''; // 填入返回 {temp:26, condition:'多云'} 的杭州天气接口
GM_addStyle('#root{overflow:auto;padding:.75em}button{font:inherit;margin:.3em}');
root.innerHTML = '<strong>杭州天气</strong><p>等待配置接口</p><small role="status"></small><div><button disabled>刷新</button><button disabled>强制刷新</button></div>';
const value = root.querySelector('p');
const status = root.querySelector('small');
const [refreshButton, forceButton] = root.querySelectorAll('button');

// 请求失败时只更新提示，保留上次成功展示的天气。
function showError(error) { status.textContent = '更新失败：' + error.message; }
if (WEATHER_URL) {
  value.textContent = '读取缓存或加载天气…';
  const task = GM_poll({
    key: 'weather:hangzhou:celsius:v1',
    interval: 2 * 60 * 60 * 1000,
    retryInterval: 10 * 60 * 1000,
    // 只在框架判定需要更新时执行；signal 让 stop 能取消请求。
    async load({ signal }) {
      const response = await GM_fetch(WEATHER_URL, { signal, timeout: 15000 });
      if (!response.ok) throw Error('HTTP ' + response.status);
      const data = await response.json();
      if (!Number.isFinite(data.temp) || typeof data.condition !== 'string') throw Error('天气数据无效');
      return { temp: data.temp, condition: data.condition };
    },
    // 缓存和新结果都由此更新界面；读取缓存不会延长到期时间。
    onData(data, info) {
      value.textContent = data.temp + '°C · ' + data.condition;
      status.textContent = (info.stale ? '旧缓存，等待更新 · ' : info.fromCache ? '本地缓存 · ' : '已更新 · ')
        + new Date(info.updatedAt).toLocaleString();
    },
    onError: showError,
  });
  refreshButton.disabled = forceButton.disabled = false;
  refreshButton.onclick = () => task.refresh().catch(showError);
  forceButton.onclick = () => task.refresh({ force: true }).catch(showError);
  GM_onDispose(() => task.stop());
}
`,
      },
    ],
  },
  {
    id: 'vue-example',
    title: '6. Vue 完整示例：天气卡片与详情',
    blocks: [
      {
        type: 'p',
        text: '展示效果：桌面卡片显示杭州的温度与天气，点击卡片打开详情；详情显示更新时间，可强制刷新、选择摄氏/华氏单位并返回。关闭弹窗后卡片保留最新单位，调整尺寸不重新加载数据。',
      },
      {
        type: 'p',
        text: '示例将单位偏好保存至 GM_cloudStorage（登录同步云端、访客保存在本地），天气始终由 GM_poll 缓存在本地。GM_fetch 获取天气，GM_info / GM_onViewChange 驱动视图，GM_openDetail / GM_closeDetail 控制弹窗，GM_onDispose 卸载 Vue 并触发任务清理。',
      },
      {
        type: 'p',
        text: '填写与上一例相同结构的接口后即可运行；不配置接口时仍可预览卡片、详情和设置，不会生成模拟天气数据。单位转换使用同一份摄氏缓存，不需要换 key 或重新请求；更换城市或接口数据结构时，应停止旧任务并使用新的 key。',
      },
      {
        type: 'code',
        text: `// ==UserScript==
// @name Vue 天气
// @description 卡片显示天气，详情切换温度单位并保存偏好
// @require vue3
// ==/UserScript==
const WEATHER_URL = ''; // 填入返回摄氏温度 {temp:26, condition:'多云'} 的杭州天气接口
const { createApp, ref, computed, onMounted, onBeforeUnmount } = Vue;
GM_addStyle(\`
  #root{container-type:size;width:100%;height:100%;box-sizing:border-box;overflow:hidden}
  .weather{height:100%;box-sizing:border-box;overflow:auto;background:#edf5ff;color:#183153;
    font-size:clamp(12px,min(4cqw,6cqh),18px)}
  .card{width:100%;min-height:100%;box-sizing:border-box;border:0;background:transparent;color:inherit;
    display:flex;flex-direction:column;align-items:center;justify-content:safe center;gap:.5em;padding:.7em}
  .card>*{max-width:100%;overflow-wrap:anywhere;flex-shrink:0}
  .temperature{font-size:clamp(24px,min(12cqw,18cqh),48px)}
  .detail{padding:1em;overflow-wrap:anywhere}.actions{display:flex;flex-wrap:wrap;gap:.5em}
  button,select{font:inherit}button{cursor:pointer}button:focus-visible{outline:2px solid #245b9e}
  .error{color:#a52727}
\`);

const app = createApp({
  setup() {
    const view = ref(GM_info.view), weather = ref(null), unit = ref('C');
    const updatedAt = ref(0), stale = ref(false), error = ref(''), requestError = ref(''), saving = ref(false);
    const hint = ref(WEATHER_URL ? '读取缓存或加载天气…' : '请先配置天气接口');
    let task, alive = true;
    // 卡片与详情读取同一个响应式状态，单位转换不重新请求接口。
    const temperature = computed(() => {
      if (!weather.value) return '—';
      const value = unit.value === 'F' ? weather.value.temp * 9 / 5 + 32 : weather.value.temp;
      return Math.round(value) + '°' + unit.value;
    });
    const updateTime = computed(() => updatedAt.value ? new Date(updatedAt.value).toLocaleString() : '暂无更新');
    const unwatchView = GM_onViewChange(next => { view.value = next; });

    // GM 方法失败时在当前界面提示，不清空已经显示的天气。
    function showError(reason) { if (alive) error.value = reason.message; }
    function openDetail() { GM_openDetail().catch(showError); }
    function closeDetail() { GM_closeDetail().catch(showError); }
    function refresh() { if (task) task.refresh({ force: true }).catch(showError); }

    // 保存字符串而非 Vue ref；等待存储确认再改变当前选择。
    async function saveUnit(event) {
      const next = event.target.value;
      if (saving.value || !['C', 'F'].includes(next)) return;
      saving.value = true;
      try {
        await GM_cloudStorage.setItem('unit', next);
        if (alive) { unit.value = next; error.value = ''; }
      } catch (reason) { showError(reason); }
      finally {
        if (alive) { saving.value = false; event.target.value = unit.value; }
      }
    }

    // 仅初始化一次；偏好保存到云端或访客本地，天气缓存由 GM_poll 管理。
    onMounted(async () => {
      try {
        const saved = await GM_cloudStorage.getItem('unit');
        if (alive && ['C', 'F'].includes(saved)) unit.value = saved;
      } catch (reason) { showError(reason); }
      if (!alive || !WEATHER_URL) return;
      task = GM_poll({
        key: 'weather:hangzhou:celsius:v1',
        interval: 2 * 60 * 60 * 1000,
        retryInterval: 10 * 60 * 1000,
        async load({ signal }) {
          const response = await GM_fetch(WEATHER_URL, { signal, timeout: 15000 });
          if (!response.ok) throw Error('HTTP ' + response.status);
          const data = await response.json();
          if (!Number.isFinite(data.temp) || typeof data.condition !== 'string') throw Error('天气数据无效');
          return { temp: data.temp, condition: data.condition };
        },
        onData(data, info) {
          requestError.value = '';
          weather.value = data;
          updatedAt.value = info.updatedAt;
          stale.value = info.stale;
          hint.value = info.stale ? '上次天气，等待更新' : '点击查看详情';
        },
        onError(reason) { if (alive) requestError.value = reason.message; },
      });
    });
    // 关闭详情不卸载；组件真正销毁时才停止任务、解除视图监听。
    onBeforeUnmount(() => { alive = false; task?.stop(); unwatchView(); });
    return { view, weather, unit, temperature, updateTime, stale,
      error: computed(() => error.value || requestError.value), hint, saving,
      configured: Boolean(WEATHER_URL), preview: GM_info.preview,
      openDetail, closeDetail, refresh, saveUnit };
  },
  template: \`
    <main class="weather">
      <!-- 整张摘要卡片可点击；详情中的控件不会嵌套在这个按钮内。 -->
      <button v-if="view === 'card'" class="card" type="button" @click="openDetail">
        <strong>杭州</strong><span class="temperature">{{ temperature }}</span>
        <span>{{ weather ? weather.condition : hint }}</span>
        <small v-if="weather">{{ hint }}</small>
        <small v-if="error" class="error" role="alert">{{ error }}</small>
      </button>
      <!-- 宿主提供弹窗外壳，这里只渲染详情正文。 -->
      <section v-else class="detail">
        <h2>杭州天气</h2><p>{{ temperature }} · {{ weather ? weather.condition : hint }}</p>
        <p>更新时间：{{ updateTime }}<span v-if="stale">（缓存已过期）</span></p>
        <label>温度单位 <select :value="unit" :disabled="saving" @change="saveUnit">
          <option value="C">摄氏度</option><option value="F">华氏度</option>
        </select></label>
        <p v-if="preview">预览中的偏好不会保存到桌面或账号。</p>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <div class="actions"><button :disabled="!configured" @click="refresh">立即刷新</button>
          <button @click="closeDetail">返回卡片</button></div>
      </section>
    </main>\`,
});
app.mount(root);
GM_onDispose(() => app.unmount());
`,
      },
      {
        type: 'p',
        text: '示例在初始化时读取单位，保存确认后更新当前状态。若还需在组件保持打开时响应其他设备修改，可按存储章节的 onChange 说明重新读取偏好；请勿在视图切换回调中重复挂载应用或启动轮询。',
      },
    ],
  },
  // 本地连接步骤集中在官网，编辑器帮助只提供任务和会话参数。
  {
    id: 'local-debug',
    title: '7. AI 开发与本地调试',
    blocks: [
      {
        type: 'p',
        text: '打开 xTab 的自定义组件窗口后，页面自动等待本机 AI IDE 连接。展开“帮助”，点击复制图标或直接选中内容，将提示词交给 AI。提示词附带当前编辑会话的 port、token、origin；右上角关闭按钮仅隐藏弹窗并停止预览，草稿和连接保留，AI 下一条开发命令会自动恢复，无需重新复制。灰色呼吸灯表示等待连接，绿色表示已连接，悬停可查看详情。',
      },
      {
        type: 'note',
        tone: 'info',
        title: '脚本保存与预览',
        text: '未登录用户脚本只保存在当前浏览器，已登录用户会保存在云端。调试源码和日志在浏览器与本机服务之间传递，不经过云端；预览存储是临时副本，最终仍需用户点击“添加到桌面”或“保存修改”。',
      },
      {
        type: 'h3',
        text: 'AI 启动本地调试服务',
      },
      {
        type: 'p',
        text: 'AI 根据本机环境选择 HTTP（Node.js 零第三方依赖）或 WebSocket（Node.js + ws），在自己的终端启动和管理临时服务，无需用户安装专用工具。参考服务需要 Node.js 22 或更新版本。请先阅读完整协议并下载参考文件：',
      },
      {
        type: 'code',
        title: '协议与参考服务（公开地址）',
        text: 'https://xtab.ycwlsoft.com/dev/xtab-debug.md\nhttps://xtab.ycwlsoft.com/dev/xtab-debug.mjs',
      },
      {
        type: 'p',
        text: '把帮助中的 port、token、origin 分别代入下面的 PORT、TOKEN、ORIGIN；来源必须完整匹配，包括扩展 ID 或本地开发端口。请勿使用固定示例凭据，也不应将会话密钥写入组件源码或云端。',
      },
      {
        type: 'code',
        title: 'HTTP：默认选择，无第三方依赖',
        text: 'node xtab-debug.mjs --mode http --port PORT --token TOKEN --origin ORIGIN',
      },
      {
        type: 'code',
        title: 'WebSocket：在参考文件目录安装 ws 后启动',
        text: 'npm install ws@8\nnode xtab-debug.mjs --mode websocket --port PORT --token TOKEN --origin ORIGIN',
      },
      {
        type: 'p',
        text: '服务仅监听 127.0.0.1，空闲 15 分钟后退出。端口占用时先检查是否为此前的同一服务，不可终止无关进程。浏览器如请求本地网络访问权限，需由用户授权；CORS 和预检响应不能代替授权。',
      },
      {
        type: 'h3',
        text: '推送源码、读取日志与验证',
      },
      {
        type: 'p',
        text: '控制地址为 http://127.0.0.1:PORT/xtab-debug。请求均携带 Authorization: Bearer TOKEN，POST 另带 Content-Type: application/json。POST /command 的请求体为 {"method":"source.set","params":{"code":"完整脚本源码"}}；源码更新后自动运行上方预览。HTTP 202 只表示命令入队，不代表预览成功。',
      },
      {
        type: 'table',
        head: ['method', 'params', '用途'],
        rows: [
          ['editor.open', '{}', '确保原编辑器打开并保留草稿，返回 editorOpen:true，不运行预览'],
          ['source.get', '{}', '读取当前源码和版本'],
          ['source.set', '{"code":"完整脚本源码"}', '更新源码并自动预览'],
          ['status', '{}', '读取 editorOpen、运行状态、视图和错误，不唤起弹窗'],
          ['run / stop', '{}', '重新运行 / 停止预览'],
          ['view', '{"view":"detail"} 或 {"view":"card"}', '切换详情与卡片'],
          ['resize', '{"width":330,"height":150}', '调整预览宽高，范围 80–4096 像素'],
          ['desktop.list', '{}', '列出与当前编辑目标关联的桌面卡片：正在编辑的实例或同一插件'],
          ['desktop.attach', '{}', '把编辑器当前源码临时推送到关联卡片并转发日志与错误，不写入桌面配置'],
          ['desktop.detach', '{}', '恢复卡片已保存的源码并停止转发'],
          ['desktop.view', '{"view":"detail"} 或 {"view":"card"}', '切换桌面卡片的详情或卡片视图'],
        ],
      },
      {
        type: 'list',
        ordered: true,
        items: [
          '每次操作前可发送 status，editorOpen 为 false 时发送 editor.open 并等待成功。source.get、source.set、run、view、resize 也会自动检查并恢复弹窗；status、stop 和事件轮询不会唤起弹窗。关闭时预览已停止，恢复后先 run 或 source.set，再切换视图或调整尺寸。',
          '提交 source.set 后记录返回的 id，轮询 GET /events?after=0；后续 after 使用上次返回的 cursor，建议每 0.5–1 秒读取。',
          '等待同 id 的 result 并确认 ok，再查看对应 preview、version、run 的 ready、log、error。ready 仅表示顶层执行结束，异步初始化仍可能失败；旧版本日志不能用于验证新代码。',
          '根据日志修改源码并再次推送；通过 view 和 resize 检查卡片、详情和不同尺寸。也可在编辑器按 Ctrl/Cmd + Enter 运行，拖动代码区右下角放大输入区，拖动预览右下角调整卡片。',
          '连接断开时浏览器自动重试。取消、返回组件列表、保存成功、打开另一个编辑目标或刷新/关闭 xTab 标签页会结束旧会话；仅误关弹窗可恢复。服务进程重启时，先返回组件列表再打开自定义组件，复制新参数重建会话。结束后终止临时服务，最终保存由用户完成。',
        ],
      },
      {
        type: 'h3',
        text: '桌面卡片调试',
      },
      {
        type: 'p',
        text: '编辑器预览正常不代表桌面正常：预览使用临时存储和独立数据副本，桌面卡片使用真实存储、真实尺寸和响应式桌面配置。组件已经添加到桌面时，status 会额外返回 desktop 数组，包含卡片 id、名称、视图、运行状态、错误原文和调试状态。应先检查 desktop，不应仅凭预览结果判断桌面状态。',
      },
      {
        type: 'list',
        items: [
          '发送 desktop.attach 把编辑器当前源码临时推送到关联卡片，并开启桌面卡片的日志与错误转发；之后 source.set / run 会同时更新预览和已连接的桌面卡片。',
          '桌面卡片的 ready、log、error 事件带 preview:"desktop" 和 desktopId；按版本和运行 ID 区分新代码与旧代码。',
          '发送 desktop.detach、stop 或结束会话会恢复卡片已保存的源码；调试推送的源码不会写入桌面配置，最终仍需用户点击保存修改。',
          'desktop 为空表示没有关联卡片：需先将组件添加至桌面，或从桌面卡片右键编辑进入当前编辑器。',
        ],
      },
      {
        type: 'p',
        text: 'GET /events 返回 events、cursor、dropped、connected。事件缓冲最多保留 512 条，dropped 为 true 表示较早记录已截断。完整身份握手、HTTP / WebSocket 帧格式、命令去重和重连规则以公开协议为准；AI 也可按协议自行实现临时服务，无需专用 IDE 插件。',
      },
    ],
  },
  {
    id: 'common-errors',
    title: '8. 常见错误',
    summary: '排查时应先查看编辑器预览日志，再核对桌面卡片上的错误原文。两者运行环境不同，预览正常不代表桌面运行正常。',
    blocks: [
      {
        type: 'note',
        tone: 'warning',
        title: '预览与桌面不是同一套环境',
        text: '编辑器预览使用临时存储和独立的数据副本，桌面卡片使用真实存储、真实尺寸和响应式桌面配置。只在桌面出现的错误，必须读取卡片上的错误原文再排查，不应反复运行预览。',
      },
      {
        type: 'table',
        head: ['现象', '常见原因', '处理'],
        rows: [
          [
            '脚本开头必须包含完整头部 / 头部必须填写 @name 和 @description / 头部字段重复：@xxx',
            '头部不在源码最开头，缺少 @name 或 @description 行，同名指令写了两次，或 @require 不是 vue3。',
            '将 // ==UserScript== 至 // ==/UserScript== 置于源码首行；@name、@description 各写一次，值可以为空；@require 只支持 vue3。',
          ],
          [
            '只支持无循环引用的普通 JSON 数据 / 请先将 Vue 响应式数据转换为普通 JSON',
            '把 Vue 的 reactive / ref 代理、函数、undefined、循环引用或 DOM 节点传给了 GM_storage 或 GM_cloudStorage。',
            '仅存储可序列化 JSON；必要时先通过 JSON.parse(JSON.stringify(value)) 或 toRaw 转为普通对象，不应直接存储响应式代理。',
          ],
          [
            '请在点击或键盘事件中打开网页',
            'GM_openURL 在定时器、Promise 回调或接口返回后调用，已经离开用户手势。',
            '在按钮或卡片的 click / keydown 里同步调用；若需先请求后打开，应在接口返回后由用户再次触发点击。',
          ],
          [
            'GM_poll 参数无效',
            'key 为空，interval / retryInterval 不是正有限毫秒数，或缺少 load / onData。',
            '按第 5 节补齐参数；更换城市、单位或数据结构时，应先 stop() 旧任务，再使用新 key 注册。',
          ],
          [
            'GM_user() 返回 null，组件显示未登录',
            '当前是访客，或登录态已退出；GM_user 不返回令牌和手机号。',
            '调用 GM_openAccount() 打开 xTab 登录；登录或切换账号后桌面组件会重新运行，重新读取即可。',
          ],
          [
            '桌面卡片显示「脚本运行出错」，原因含 Failed to execute postMessage on Window: #<Object> could not be cloned.',
            '桌面配置里的对象被宿主的响应式系统包装成 Proxy，旧版 xTab 直接把它传给沙箱，结构化克隆失败；并非脚本语法错误，编辑器预览通常正常。',
            '更新或重新加载 xTab 到包含修复的版本；脚本侧不应将 Vue 响应式代理、函数或 DOM 传给 GM 方法；若仍出现，应复制卡片错误原文交给 AI，并要求通过 desktop.attach 调试桌面卡片，不应仅检查编辑器预览。',
          ],
          [
            '脚本运行出错，原因含 HTTP 403、HTTP 429 或 Failed to fetch',
            '目标站点拒绝、频率限制或跨域；扩展版按站点权限直连，网页版遵循 CORS。',
            '检查 response.ok 和状态码；应优先使用 GM_fetch，而非页面 fetch；失败时保留上次成功内容并显示原因。',
          ],
          [
            '卡片白屏、内容溢出或字号异常',
            '固定像素宽高、按格数硬编码模板、root 未铺满，或 container-type:size 未生效。',
            'root 应使用 flex/grid 铺满；字号用 clamp() 和 cqw/cqh；Canvas 或图表用 ResizeObserver 重绘；应覆盖宽扁、窄高与长文本场景。',
          ],
          [
            '点击卡片打不开详情',
            '卡片点击没有调用 GM_openDetail()，或内部按钮嵌套导致事件冒泡或重复触发。',
            '在卡片根元素的 click 中调用；内部按钮应添加 @click.stop；详情正文只根据 GM_onViewChange 切换。',
          ],
        ],
      },
      {
        type: 'h3',
        text: '排查顺序',
      },
      {
        type: 'list',
        ordered: true,
        items: [
          '首先查看编辑器预览的 log 与 error，排除头部、语法和接口错误；ready 只表示顶层执行结束，异步初始化仍可能失败。',
          '预览正常但桌面报错时，应读取桌面卡片上的完整错误原文；不应以预览结果替代桌面验证。',
          '将错误原文、复现步骤与相关源码提供给 AI；组件已在桌面时，应明确要求 AI 调试桌面卡片，而非仅检查编辑器预览。',
          '修改后重新运行；桌面卡片执行的是已保存源码，保存修改或重新添加后才会更新。',
        ],
      },
    ],
  },
]

