/* xTab 组件开发文档：与当前运行时及 AGENTS.md 中的组件配置契约同步维护。 */
window.XTAB_WIDGET_DOC = [
  {
    id: 'card-lifecycle',
    title: '组件生命周期',
    blocks: [
      {type:'p',text:'本节优先于其他示例和历史行为，适用于官方、第三方与自写组件。新标签页优先展示缓存；未打开的卡片默认冻结，不提供 keepAlive 常驻开关。冻结须卸载 iframe 与执行上下文，而非仅隐藏 DOM 或暂停轮询。'},
      {type:'table',head:['阶段','宿主行为 / 作者责任'],rows:[
        ['创建 / 挂载','启动新实例，root 与声明的库就绪后执行源码；注册监听后读取配置和业务缓存。每次唤醒都重新初始化。'],
        ['绘制 / 可见','卡片生成静态展示；详情与独立页执行交互。脚本就绪、首帧绘制、业务请求完成是三个不同状态。'],
        ['冻结前','宿主等待已提交业务写入与受控请求，确认字体、布局稳定后采集。修改时及时保存，不依赖冻结前临时补写。'],
        ['冻结','仅保留图片、可选声明式榜单与宿主调度信息，卸载卡片 iframe。此状态没有可执行的组件回调。'],
        ['唤醒','点击立即显示详情加载界面；到期任务由宿主队列短暂运行卡片。重新读取持久化数据，不恢复旧 JS 内存。'],
        ['隐藏 / 销毁','隐藏仅描述可见性，不代表已经释放内存。关闭详情销毁详情实例并更新、重新冻结卡片；移除组件清理运行资源。'],
      ]},
      {type:'p',text:'冻结后，自建循环、setTimeout、setInterval、requestAnimationFrame、观察器和闭包均不会继续执行；不会自动转成后台任务，也不会在唤醒时从原指令位置恢复或补执行。不得依赖未保存草稿、全局变量或旧回调。Vue 挂载/卸载钩子只作用于当前实例。'},
      {type:'table',head:['已有接口','生命周期用法'],rows:[
        ['源码入口 / Vue onMounted','每次新建实例重新挂载。GM_info.view 区分 card、detail、page、background。'],
        ['GM_staticCard.entry / ready','可选声明入口动作或展示更新时间；不声明也默认冻结。它们不是允许永久运行的开关。'],
        ['GM_poll / nextRefreshAt','业务定时请求使用 GM_poll，每个组件最多一个逻辑任务，正常与失败重试周期最低 1 小时；展示定时更新用 ready 的 nextRefreshAt（最早为声明后 1 小时）。宿主保存截止时间、统一排队，到期短暂唤醒，完成后再次冻结。'],
        ['GM_onBeforeDetailClose','详情正常关闭时可等待保存；失败或超时保留窗口。关键数据仍应随修改及时保存。'],
        ['GM_onDispose','同步 best-effort 清理，可 app.unmount()、取消观察器；不等待异步保存，浏览器强关不保证执行。'],
        ['GM_onViewChange / GM_onDetailClose','只通知仍存活的实例；冻结后没有接收者。详情必须独立读取并保存，不能靠回传到卡片后才保存。'],
      ]},
      {type:'list',items:[
        '卡片默认展示与打开；ready 的 tabs 可声明宿主托管的缓存榜单，切换、滚动与链接跳转不运行组件脚本。编辑、播放等复杂交互限于详情或独立页。默认点击打开详情，显式声明的 URL / 页面 / 详情动作优先。',
        '不安全或无法复制的画面使用不含正文的通用入口。显示缓存写入失败不得导致卡片永久常驻；业务写入失败须保留错误与待保存状态，不得强制停止造成数据丢失，亦不得虚报冻结成功。',
        '热缓存未到期不启动卡片。普通自动卡片由宿主跨日校准显示；更精确的时间界面应声明 nextRefreshAt。关闭详情后重新读取已保存业务数据并更新卡片。',
        '持续后台任务使用独立 @background 能力及用户显式授权；卡片冻结不关闭已授权后台，也不自动启动后台。媒体在已打开的详情或独立页运行。',
        '配置只用 GM_cloudStorage，业务数据独立存储；不能依赖浏览器关闭时保存。本文列出的已有接口可用，没有额外的 onFrozen 或自动恢复内存钩子。',
        '组件内（含输入框与富文本）默认禁止浏览器原生右键菜单，组件可自行监听 contextmenu 绘制菜单；桌面卡片右键仍由宿主显示组件菜单（含 GM_getCard().menu 注册项），组件不能恢复原生菜单。',
      ]},
    ],
  },
  {
    id: 'static-card',
    title: '静态卡片与按需运行',
    blocks: [
      { type: 'p', text: '新标签页先展示本机卡片图片缓存，再按需查询；展示内容未变则保留原节点，无需组件提供变化标记。天气沿用 GM_poll 到期查询；无定时数据的入口无需设置更新期限。云盘等操作型组件在详情打开、业务操作完成或主动刷新后自行查询并重绘；ready 展示卡片在关闭详情后也会重新运行卡片入口读取数据，更新期间保留旧画面，entry 纯入口无需重建。其他设备的变化不自动推送，须下次查询获取。普通卡片同样默认采集后冻结；含输入、私密内容或不支持画面时仅显示通用入口，不复制正文。' },
      { type: 'p', text: 'GM_staticCard 只用于卡片视图：entry({title, icon?, action}) 声明文字/位图入口；ready({action, nextRefreshAt?, tabs?}) 声明当前界面可静态化。action 为 {type:"detail", options?} 、{type:"page", route} 或 {type:"url", url}（点击后新标签打开 HTTP/HTTPS，保留网址标记）。Promise 成功仅表示请求受理。宿主确认写入与任务结束后，保存受控图片并卸载卡片沙箱；预览只验证参数，不保存或卸载，详情与后台调用会拒绝。未声明的组件也默认冻结，点击打开独立详情。' },
      { type: 'list', items: [
        '详情须独立读取配置与业务缓存，不得依赖卡片闭包、未保存数据或 GM_onDetailClose 回传后保存。输入、私密区域、媒体、卡片菜单、未完成请求和失败写入会阻止休眠。',
        '点击静态层立即显示宿主详情加载界面；脚本 ready、可见首屏 painted、业务网络完成是三个不同状态。可见首屏可以是组件自己的加载界面。初始化超时显示错误；业务请求继续沿用原组件实现。',
        'GM_poll 的原到期时间和重试规则继续生效，宿主到期短暂启动卡片，保留旧图片，成功后替换并再次卸载。页面隐藏、分组不可见或详情打开时延后；关闭标签不会启动后台。日历等可用 nextRefreshAt 指定下一次展示更新时间；最早为声明后 1 小时，过短的未来时间自动提高并在控制台提示。',
        '图片封面不提供文字选择，不保留原事件回调。普通卡片执行声明式整卡动作；可选 tabs 由宿主渲染有限缓存榜单，支持悬停、触摸和键盘切换、列表滚动及安全文章链接。切换只改变当前显示，不回写配置、不发请求、不唤醒组件；点击卡片空白位置执行 action（榜单标签与文章链接保持各自交互，不触发详情）。',
        '采集有限 HTML/SVG 节点、计算样式和内嵌位图后封装为图片，首屏只以 img 展示，不接受原始 HTML、事件属性、外链、节点样式中的 CSS URL、输入和嵌入文档。采集等待字体并检查布局稳定；已内嵌且使用的字体可随图片保存，最多 4 项、字体数据合计 64000 字符，不额外下载字体。不能安全采集时使用通用入口并冻结；未成功保存的业务数据除外，须显式报告阻塞。每卡最多 500 节点、24 层、256 KiB；本机显示缓存最多 24 条/2 MiB，不能据此推算运行内存。',
        '显示缓存按账号、实例、源码、资源包、配置、尺寸与主题失效；它不是业务数据或配置来源，不会回写 GM_cloudStorage。',
      ] },
      { type: 'p', text: 'tabs 格式为 {active, boards:[{id,label,items:[{title,url,meta?}],message?}]}。active 必须匹配唯一 id；最多 12 个榜单、每榜 50 条且总计 300 条，UTF-8 合计不超过 64 KiB，与图片共同受每卡 256 KiB 限制。id/label/meta 最长 80 字符，title/message 最长 500，url 最长 4096 且只能为无凭据 HTTP/HTTPS；不接受 HTML、样式或回调。请在配置及所有待展示榜单读取完成后声明，首次初始化可在 root 设置 data-xtab-loading，完成后移除；宿主有界等待，不应永久保留标记。无数据时提交明确 message，不得编造条目。' },
      { type: 'code', title: '冻结榜单：交互由宿主操作缓存', text: `GM_staticCard.ready({
  action: { type: 'detail', options: { header: false } },
  tabs: { active: 'news', boards: [{ id: 'news', label: '新闻', items: [
    { title: '文章标题', url: 'https://example.com/article', meta: '1.2万' }
  ] }] }
}).catch(error => { root.title = error.message; });` },
      { type: 'code', title: '静态入口：详情独立初始化', text: `// ==UserScript==
// @name 静态入口
// @description 点击后独立加载详情
// ==/UserScript==
if (GM_info.view === 'card') {
  root.textContent = '打开工具';
  GM_staticCard.entry({ title: '打开工具', action: { type: 'detail', options: { header: false, width: 600, height: 400 } } }).catch(error => { root.title = error.message; });
} else {
  root.textContent = '在这里独立读取配置和业务数据。';
}
` },
      { type: 'code', title: '天气：沿用业务轮询，更新后再静态化', text: `// ==UserScript==
// @name 静态天气示例
// @description 配置与业务数据分离，到期短暂更新卡片
// ==/UserScript==
const WEATHER_URL = ''; // 填入支持 city 参数且返回 {temp:26, condition:'多云'} 的接口
let task, revision = 0;
GM_addStyle('#root{padding:16px;font:16px system-ui;display:grid;place-content:center;overflow:auto}');
const action = { type: 'detail', options: { header: false, width: 600, height: 400 } };
async function initialize() {
  const current = ++revision;
  try {
    const preferences = await GM_cloudStorage.getItem('preferences');
    if (current !== revision) return;
    const city = typeof preferences?.city === 'string' ? preferences.city : '杭州';
    if (!WEATHER_URL) { root.textContent = '请填写天气接口'; return; }
    task?.stop();
    task = GM_poll({ key: 'static-weather:' + city, interval: 7200000, retryInterval: 3600000,
      async load({ signal }) {
        const url = new URL(WEATHER_URL); url.searchParams.set('city', city);
        const response = await GM_fetch(url.href, { signal });
        if (!response.ok) throw Error('天气接口暂不可用');
        const data = await response.json();
        if (!Number.isFinite(data.temp) || typeof data.condition !== 'string') throw Error('天气数据无效');
        return { temp: data.temp, condition: data.condition };
      },
      onData(data) {
        if (current !== revision) return;
        root.textContent = city + ' · ' + data.temp + '°C · ' + data.condition;
        if (GM_info.view === 'card') GM_staticCard.ready({ action }).catch(error => { root.title = error.message; });
      },
      onError(error) { if (current === revision) root.title = '更新失败，保留已有内容：' + error.message; },
    });
  } catch (error) { if (current === revision) root.title = '配置读取失败，保留已有内容：' + error.message; }
}
// 先监听再初读；读取失败不写默认值，不将天气响应写入配置。
const unlisten = GM_cloudStorage.onChange(event => { if (event.key === null || event.key === 'preferences') void initialize(); });
void initialize();
GM_onDispose(() => { revision++; unlisten(); task?.stop(); });
` },
    ],
  },
  {
    id: 'purpose',
    title: '1. 卡片、详情与布局',
    blocks: [
      {
        type: 'p',
        text: '组件负责业务数据、卡片内容与详情正文；宿主管理桌面布局与详情外壳。卡片展示摘要，详情承载完整信息与设置；加载、空态与错误须明确可见。',
      },
      {
        type: 'h3',
        text: '卡片布局',
      },
      {
        type: 'list',
        items: [
          '卡片宽、高各为 1–9 格。@size 按行x列声明，例如 1x2 表示高 1、宽 2；用户可继续调整。须适配 1×1、2×2、3×2、4×2（宽×高）及更宽、窄高档位。',
          'root 尺寸由宿主提供。使用 flex/grid 自适应，不固定卡片像素宽高，不按每种格数组合重复建模板。小卡保留核心信息，长文本换行或省略，溢出内容内部滚动。',
          'GM_getCard().layout 提供声明与实际行列、像素尺寸、格子和间距；GM_onLayoutChange 通知变化，字段见第 3 节。列数不足时会压缩渲染宽度，应以实际容器为准。',
          '调整尺寸仅重新排版；Canvas/图表通过 ResizeObserver 重绘，不重复挂载应用、注册 GM_poll 或请求数据。字号与间距可用 clamp()、cqw/cqh 随容器变化。',
          '商城保留 1×1、2×1、1×2 与推荐尺寸；@sizes 声明的额外档位标为「支持」，格式见第 11 节。',
        ],
      },
      {
        type: 'h3',
        text: '尺寸参考（宽×高，px）',
      },
      {
        type: 'table',
        head: ['尺寸', '桌面最小', '桌面最大', '手机最小', '手机最大'],
        rows: [
          ['1×1', '36×36', '100×100', '52×52', '76×76'],
          ['2×1', '72×36', '300×100', '104×52', '172×76'],
          ['2×2', '72×72', '300×300', '104×104', '172×172'],
          ['3×2', '108×72', '500×300', '156×104', '268×172'],
          ['4×2', '144×72', '700×300', '208×104', '364×172'],
          ['5×2', '180×72', '900×300', '260×104', '460×172'],
          ['6×2', '216×72', '1100×300', '312×104', '556×172'],
          ['9×2', '324×72', '1700×300', '468×104', '844×172'],
        ],
      },
      {
        type: 'p',
        text: '桌面单格 36–100px、间距 0–100px；窗口变窄时格子与间距最低缩至设置值的 0.72 倍。手机单格 52–76px、间距 0–20px。表中为理论范围，实际宽度受可用列数限制。宽 = 列数×单格 + (列数−1)×列间距；高按行数及行间距计算。',
      },
      {
        type: 'h3',
        text: '卡片与详情',
      },
      {
        type: 'list',
        items: [
          '默认静态卡片的点击与键盘由宿主处理并打开独立详情；自定义动作使用 GM_staticCard 的 action。卡片内榜单切换与文章链接须声明 ready 的 tabs，由宿主管理事件；其他交互限于详情或独立页。',
          '卡片、详情分别在独立沙箱中从 GM_info.view 初始化，不共享内存。临时数据用 GM_openDetail(options,data) / GM_info.detailData 传入，用 GM_closeDetail(data) 或 GM_setDetailData(data) 回传，卡片通过 GM_onDetailClose 接收。',
          '详情由宿主提供遮罩和响应式外壳，窄屏（≤720px）自动全屏。header 默认 false，组件须提供关闭/返回入口；header:true 显示宿主标题栏。关闭方式及独立窗口见第 3 节。',
          '关闭详情会销毁详情沙箱，卡片继续运行。配置通过 GM_cloudStorage 保存，本地业务数据使用 GM_storage，临时快照不得覆盖当前配置。',
        ],
      },
      {
        type: 'h3',
        text: '弹窗视口约束',
      },
      {
        type: 'list',
        items: [
          '详情、确认框、抽屉和选择面板的外框宽高均不得超过可用视口；iframe 内以自身容器为准，不使用 screen.width/height。详情外壳使用 GM_openDetail，组件内弹层自行约束。',
          '使用 border-box，将边框、内外边距、标题栏和定位偏移计入尺寸上限。min-width/min-height 必须可收缩；最大化同样不得越界。',
          '溢出内容在弹窗内部滚动；flex/grid 正文设置 min-width:0、min-height:0。关闭、返回和确认操作须可见或可滚动到达，不得裁切。',
          '拖动、缩放、窗口变化和屏幕旋转后重新约束尺寸及位置。验收覆盖常规桌面、320×240、窄 iframe、长文本/长列表、深浅主题及最大化。',
          '桌面端可拖动或调整尺寸的居中详情窗，由宿主按当前用户和组件实例在本浏览器记住普通窗口的尺寸与位置；重开及退出最大化时恢复，并按当前视口收紧。此记录不参与组件配置同步；预览、外置窗口、指定对齐或偏移的窗口不适用，小屏显示不覆盖桌面记录。',
        ],
      },
      {
        type: 'code',
        title: '组件内小弹层的尺寸与滚动示例（详情外壳仍由 GM_openDetail 提供）',
        text: `.component-panel {
  box-sizing: border-box;
  width: min(480px, calc(100vw - 16px));
  max-width: 100%;
  max-height: calc(100dvh - 16px);
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: auto;
}
.component-panel > header, .component-panel > footer { flex-shrink: 0; }
.component-panel__body { min-width: 0; min-height: 0; overflow: auto; }
/* 居中或锚点定位时另行限制位置，确保四边均在当前视口内。 */`,
      },
    ],
  },
  {
    id: 'header',
    title: '2. 脚本格式与开发规范',
    blocks: [
      {
        type: 'p',
        text: '提交单个普通 JavaScript 文件，界面挂载至 root。头部位于源码开头；@name、@description 须各出现一次，值可为空；名称与说明不得在别处定义。',
      },
      {
        type: 'code',
        text: `// ==UserScript==
// @name 天气
// @description 显示天气，点击查看详情
// @category 生活
// @size 2x2
// @version 1.0.0
// @author 作者
// @require vue3
// ==/UserScript==`,
      },
      {
        type: 'p',
        text: '@category、@size、@version、@author、@require 均可省略。@require vue3 提供 Vue 3.5.26 完整全局构建（含模板编译器），直接使用 Vue.createApp；如不使用 Vue，可移除该行。异步初始化须置于 async 函数；不支持直接运行 .vue、TypeScript、JSX、静态 import/export 或顶层 await。',
      },
      {
        type: 'p',
        text: '各组件的 DOM 与数据独立，资源、草稿及消息限额按对应接口执行。存储只能读写自身组件身份下的 GM_storage / GM_cloudStorage，不得访问其他组件、外层桌面、账号令牌或扩展 API。卡片与详情沙箱允许直连任意 HTTP(S)/WS(S) 地址（含原生 fetch / WebSocket），真实网络交互仅在已打开的详情或独立页进行；卡片冻结或详情关闭后沙箱卸载，连接随执行上下文释放。',
      },
      {
        type: 'p',
        text: '执行时 root 与头部声明的库已就绪；每次运行仅挂载一次界面。Vue 中 GM_info.view 非响应式变量，须用 ref 接收 GM_onViewChange 通知。外部数据须经 Vue 插值或 textContent 渲染，不得直接拼接 HTML。',
      },
      {
        type: 'p',
        text: '业务数据须随修改及时保存，不得等待销毁回调。GM_onDispose 仅用于同步卸载应用、停止自建任务与断开观察器；关闭详情会清理详情沙箱；删除、停用、重新运行或结束预览同样清理对应实例。浏览器强制结束不保证清理回调执行。',
      },
      {
        type: 'p',
        text: '修改已有组件须原地修改当前组件或本机工作副本，保留原有作品 ID、实例与存储身份，不新增副本；除非用户明确要求复制一份副本，或修改他人开源组件按权限规则必须创建独立副本，否则能不用副本就不用副本。已创建的副本后续修改继续复用，不得每次修改都重新复制。',
      },
      {
        type: 'p',
        text: '组件默认闭源：新建组件（含编辑器新建、ZIP 上传及 AI 创建）的开源状态默认为闭源，仅当用户明确要求「开源」「公开源码」或「允许下载 ZIP」时才设为开源；AI 创建组件默认闭源，不得自行推断或默认开放源码。闭源组件仅允许使用，作者仍可编辑自己的工作副本；提交审核与发布沿用当前开源状态，不因送审自动开源。存量组件与历史记录沿用原有开源标记，不因新默认值批量变更。',
      },
      {
        type: 'p',
        text: '新建组件必须在组件项目根目录创建 AGENTS.MD（文件名全大写），记录用户创建该组件的需求、规则、禁止事项与验收口径；后续修改、审查与发布前先读取并同步更新。提交审核或打包发布时，将 AGENTS.MD 作为组件包根目录文件一并随包发布，供后续维护者与 AI 客户端读取；不与 GM_cloudStorage 配置或 GM_storage 业务数据混用。存量组件不强制补建。',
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
          [
            'GM_info',
            '只读：name、description、preview、size（行x列）、theme、viewport、cardBounds、cardRadius、view（card/detail/page/background）、data（初始业务数据副本）、detailData（打开详情时传入的数据副本）。',
          ],
          [
            '分享链接入口参数',
            '公开组件可使用 https://xtab.ycwlsoft.com/plugin.html?c=<邀请码>#/d/<公开组件 ID> 打开短链直达详情（邀请码会作为 GM_info.detailData.inviteCode 传入）；通用写法为 https://xtab.ycwlsoft.com/plugin.html?data=<URL 编码的 JSON 对象>#/d/<公开组件 ID>，旧的 #/detail/<公开组件 ID> 路由与 data 写法继续兼容。data 可选，限 4096 UTF-8 字节，首次详情实例通过 GM_info.detailData 读取。扩展接管时保留参数。参数是链接提供的不可信输入，组件必须校验字段、类型及业务权限；仅携带公开信息（如邀请码），不要包含账号令牌、座位凭据或私密正文，宿主不会将其写入配置或业务存储。本机 local-* 草稿不能用作公开组件 ID。',
          ],
          [
            'GM_getCard()',
            '仅卡片与详情视图可用（独立页、后台抛错），返回卡片句柄。layout 为只读布局快照：size、rows/columns（声明行列）、renderedRows/renderedColumns（实际渲染行列）、width/height、cell/gap/rowGap、compressed（编辑器预览中 cell 按容器推算、gap/rowGap 为 0）；menu/style/classList/setAttribute 用于卡片右键菜单与外观。',
          ],
          ['GM_addStyle(css)', '插入 CSS，返回 style 元素。'],
          [
            'GM_notify({ id, title, body?, ackText? })',
            'Promise<{shown, acknowledged?, duplicate?}>；在桌面右上侧弹出提醒浮层，由宿主渲染并受视口约束。id 用于去重与已确认记录，用户点击「我已知道了」（可自定义 ackText）后宿主持久化确认状态，相同 id 不再弹出；后台上下文不可用，编辑器预览不弹出。配合 GM_poll 定时检查到期事项。',
          ],
          ['GM_ui', '官方 UI：register / enhance / install、message / notification / loading。普通 HTML 与 Vue 共用；无需网络依赖，后台和网页插件不可用。用法见本节「内置 UI」。'],
          [
            'GM_openDetail(options?, data?) / GM_closeDetail(data?)',
            'Promise<void>；打开详情 / 关闭并返回卡片。data 为临时普通 JSON：详情通过 GM_info.detailData 读取，关闭时仅仍存活的卡片可通过 GM_onDetailClose 接收；冻结卡片重新读取已保存数据。选项见下表；header 默认 false。',
          ],
          [
            'GM_openDetailForm(form, options?, data?)',
            '卡片或详情视图可用。form 为 dialog（页内）、pip（无边框画中画）或 popup（独立窗口，需用户手势）；options/data 同 GM_openDetail。pip 优先使用浏览器原生画中画，默认 mask:false、maskBlur:false、shadow:false，页内回退保持相同默认，可显式覆盖；操作系统窗口装饰不由插件控制。外置详情仍以 detail 沙箱运行，关闭及回传一致。pip/popup 仅 Chromium 扩展支持，其他环境或被拦截时回退页内详情。详情内调用会先等待 GM_onBeforeDetailClose 保存检查，成功后销毁当前实例并创建目标详情，data 交给新实例；保存失败保留当前窗口。导航期间卡片保持冻结。不应等待该调用后在旧实例继续修改状态；只改尺寸或标题使用 GM_setDetailOptions。',
          ],
          [
            'GM_setDetailData(data)',
            '仅详情视图可用，设置关闭详情时回传给卡片的数据（Esc、点击遮罩、宿主关闭按钮也会携带），返回 Promise<void>。',
          ],
          ['GM_onDetailClose(fn)', '仅卡片视图可用，仅实例仍存活时在详情关闭后调用 fn(data)（无数据为 null）；冻结后不接收，不能依赖回传保存正文；返回取消监听函数。'],
          [
            'GM_onBeforeDetailClose(fn)',
            '仅详情视图可用，返回取消注册函数。正常关闭等待回调完成，失败或 15 秒超时保留窗口；重复关闭不重复执行。回调中不得再次关闭详情，页面刷新或浏览器强关不保证执行。',
          ],
          ['GM_onViewChange(fn)', '视图变化后调用 fn(view)，注册时不触发；返回取消监听函数。'],
          [
            'GM_onLayoutChange(fn)',
            '卡片尺寸、行列数、格子或间距变化后调用 fn(layout)，参数与 GM_getCard().layout 相同，注册时不立即触发；返回取消监听函数。',
          ],
          ['GM_onDispose(fn)', '销毁前执行同步清理，返回取消注册函数；适合 app.unmount()、断开观察器。'],
          [
            'GM_openPage(route?) / GM_setRoute(route)',
            '返回 Promise<void>；打开当前组件的独立标签页 / 在独立页内切换地址栏路由；卡片与详情中调用会打开新标签页，独立页（GM_info.view === "page"）中调用保留当前标签页。route 为 1–200 字符的可见路径字符串；独立页通过 GM_info.route 与 GM_onRouteChange(fn) 获取当前路由。',
          ],
          [
            'GM_pagePostMessage(data) / GM_onPageMessage(fn)',
            '同组件卡片、详情与独立页之间的普通 JSON 广播（单条 256 KB），不持久化、不经过存储；GM_onPageMessage 返回取消监听函数，发送方不会收到自己的广播。后台视图不可用。',
          ],
          ['GM_backgroundConnect(options?)', 'Promise<端口>；连接组件后台，start 默认 true。声明、端口方法、权限及生命周期见第 8 节。'],
          [
            'GM_user()',
            '返回 Promise<{id, name, avatar} | null>；读取当前 xTab 账号，与备忘录共用登录态。访客返回 null；avatar 是可直接用于 img src 的图片地址；不返回令牌、手机号等敏感字段。',
          ],
          ['GM_openAccount()', '返回 Promise<void>；打开 xTab 登录/账号面板，用于 GM_user() 返回 null 时引导登录。'],
          [
            'GM_getLocation()',
            '返回 Promise<{status, source: "ip", city}>；只读共享 IP 城市，不可用时为 {status:"unavailable", source:"ip", city:null}。不返回原始 IP、不用 GPS，编辑器预览返回不可用；组件不得重复定位或另建定位缓存，自动城市不写入 GM_cloudStorage，手动选城和开关仍属于配置。',
          ],
          [
            'GM_openURL(url, options?)',
            '在真实点击或键盘事件中打开 HTTP/HTTPS 地址；返回 undefined，预览不打开。options.newTab 默认 true（新标签页），传 false 在当前标签页打开。',
          ],
          [
            'GM_openAggregateSearch(options)',
            '在真实点击或键盘事件中打开内置聚合搜索页，每个搜索引擎一列（扩展环境按标签页临时移除 iframe 嵌入限制）；返回 undefined，预览不打开。options.query 为关键词（最多 220 字符），options.engines 为 1–4 个 { key, title, url }（url 为最终 http/https 搜索地址），options.newTab 默认 true（新标签页），传 false 在当前标签页打开。',
          ],
          [
            'GM_createMedia(options)',
            '由非沙箱宿主代理播放 MP4 / HLS(m3u8)，返回 Promise<媒体句柄>；参数含 url、rect、type、controls、autoplay、muted、volume、title、radius、pauseIndicator，句柄支持 setRect/setOverlayRects/setVisible/setInteractive/play/pause/seek/setMuted/setVolume/setPlaybackRate/load/state/on/close。pauseIndicator为布尔值，默认false；true时在已有画面的暂停状态中央显示半透明双竖条，不拦截点击，播放结束、错误或隐藏时不显示；load(url,options)也接受该选项。setPlaybackRate 接受0.25～4的有限数字；state和事件快照包含currentTime、duration、paused、volume、muted、playbackRate。可监听timeupdate、durationchange、seeking、seeked、ratechange，以及loadedmetadata/play/playing/pause/ended/waiting/canplay/volumechange/error。自绘独立底部控制栏时传controls:false，并将rect限制在画面区域。setOverlayRects(rects)接收最多8个沙箱视口坐标矩形（x/y/width/height），让沙箱自绘的不透明矩形浮层显示在媒体上方；只遮挡覆盖像素（包括暂停标识），不改变画面尺寸或播放状态。浮层位置变化后更新，关闭时传空数组清除。',
          ],
          [
            'media.setPicture(picture)',
            '返回Promise<void>，局部更新画面设置；GM_createMedia(options)及media.load(url,options)也可传options.picture。picture为普通JSON对象，只接受fit（contain完整显示/cover裁切铺满/fill拉伸铺满，默认contain）、brightness亮度/contrast对比度/saturation饱和度（有限数字0～2，默认1）、temperature色温（有限数字-1～1，默认0，负值偏冷、正值偏暖）。未传字段保留当前值，未知字段或非法值会整次拒绝。state()与事件快照包含picture副本；画面更新不改变播放位置或浮层裁剪，暂停标识不受颜色设置影响。需要固定画幅时由界面约束setRect矩形，picture不接受aspect。偏好仍通过GM_cloudStorage保存，不把媒体地址、播放进度或业务响应写入配置。',
          ],
          ['GM_fetch(url, options?)', '返回 Promise<GMResponse>；浏览器直连 HTTP/HTTPS，不需要登录，不走服务端代理。组件也可在详情/独立页沙箱内直接使用原生 fetch、XMLHttpRequest 与 WebSocket（含 ws/wss），目标地址不限，但无法读取宿主或其他组件数据。'],
          [
            'GM_renderPage(url, options?)',
            'Promise<{url,title,mode,data}>；等待 JS 页面渲染后按声明规则只读提取。仅扩展可用，预览不可用；模式、参数及示例见第 7 节。',
          ],
          [
            'GM_loadLibrary(nameOrUrl)',
            '传入内置名 "player" 返回 Promise<{createPlayer}>，用于复用宿主随包提供的播放器界面，无需下载库或自行绑定SDK；桌面组件、详情与组件独立页可用，后台上下文和网页插件不支持。其他值保持组件沙箱在线/包内全局 JS 库（UMD/IIFE）的加载行为，返回 Promise<void>，await后使用window上的导出，同一地址合并加载并只执行一次。',
          ],
          [
            'player.createPlayer(container, options)',
            '先 const player = await GM_loadLibrary("player")，再将有可用尺寸的DOM容器与options传入createPlayer。options.url为HTTP/HTTPS媒体地址；可选type（auto/hls/video）、title、autoplay（默认true）、theme（light/dark）、settingsKey（默认playerPreferences）、onStatus和onError回调。同步返回控制器，ready是初始化Promise；play()/pause()控制播放，state()返回当前快照副本，resize()重新约束画面与浮层，setTheme(theme)更新主题，destroy()/close()销毁。提供底部单行控件、悬停音量/倍速面板、点击音量按钮静音、暂停中央标识，以及自动隐藏控件/记住音量与倍速的设置。画面页支持自动/16:9/4:3/1:1画幅、完整显示/填满裁切/拉伸铺满、默认/柔和/鲜艳预设、亮度/对比度/饱和度/冷暖色温及恢复默认；固定比例会按所选画幅拉伸。偏好通过本组件GM_cloudStorage保存；同实例多个播放器需独立偏好时使用不同settingsKey，媒体地址和播放进度不会进入配置。沙箱销毁时自动清理，也可提前调用destroy()。',
          ],
        ],
      },
      {
        type: 'h3',
        text: 'GM_openDetail 详情配置项',
      },
      {
        type: 'p',
        text: '以下选项均可用于 GM_openDetail(options)、GM_setDetailOptions(options) 与 AI widget.detail.open/update 的 options；未传字段保留当前值，关闭重开或重复打开省略字段时恢复默认。数字超范围会夹紧；类型错误、未知字段或非法枚举/颜色会原子拒绝整次更新。详情默认沉浸式（header:false）：由组件自绘与卡片一致的顶栏并提供关闭（GM_closeDetail）、按需提供全屏（GM_setDetailOptions）与独立页（GM_openPage）入口；仅在需要宿主拖拽标题栏等明确场景使用 header:true。',
      },
      {
        type: 'table',
        head: ['选项', '默认值', '说明'],
        rows: [
          ['width / height', '960 / 760', '百分比字符串（如 "90%"）或像素数字；宽度夹紧 240–1920、高度 160–1440；小屏保留 20px 安全间距'],
          ['radius', '18', '圆角 0–40px'],
          ['fullscreen', 'false', '打开即铺满标签页（非浏览器 F11），小屏仍自动全屏'],
          ['header', 'false', '是否显示宿主标题栏（标题、按钮、拖拽区）；默认 false 不显示任何宿主头部'],
          ['title', '组件 @name', '自定义标题，最多 80 字符且不能包含控制字符'],
          ['showOpenPage / showFullscreen / showClose', 'true', '是否显示标题栏的「在标签页打开」「全屏」「关闭」按钮'],
          ['frame', 'false', '使用旧版内置组件边框、底色、投影与遮罩'],
          ['mask / maskBlur', 'true / true；pip为false / false', '是否显示遮罩背景 / 是否启用背景模糊；mask:false 时遮罩透明但仍可点击外部区域'],
          [
            'maskColor / background / color',
            '主题默认',
            '遮罩色、弹窗背景色、文字色；支持 #rgb/#rrggbb/#rrggbbaa、rgb()/rgba()/hsl()/hsla() 或常见颜色名',
          ],
          ['border / shadow', 'false / true；pip投影默认false', '是否绘制弹窗边框 / 投影'],
          ['padding', '0', '正文区域内边距 0–120px'],
          ['minWidth / minHeight', '240 / 160', '最小尺寸 120–1920 / 80–1440px，同时约束拖拽缩放'],
          ['maxWidth / maxHeight', '视口上限', '最大尺寸 240–3840 / 120–3840px，不能小于对应 min'],
          ['resizable', 'false', '显示右下角拖拽手柄，支持鼠标/触控与方向键（10px，Shift 50px）'],
          ['draggable', 'true', '默认允许移动窗口位置：宿主标题栏空白处或自绘标题栏声明的 dragRegion/dragRegions 均可拖动，限制在视口内；传 false 禁用'],
          ['dragRegion / dragRegions', '无', '沉浸式详情自绘顶栏时声明相对窗口左上角的透明拖拽矩形（{x,y,width,height}，至多 8 块），不遮挡交互控件'],
          ['align / offset', 'center / 20', '垂直对齐 center/top/bottom；top/bottom 时距视口边缘 0–2000px'],
          ['animation', 'true', '打开时播放淡入缩放动画；false 立即显示，系统减少动效时始终关闭'],
          [
            'closeOnBackdrop / closeOnEsc',
            'false / false',
            '点击遮罩 / 按 Esc 是否关闭详情；默认 false 不关闭，传 true 启用对应方式，仍需保留关闭按钮或调用 GM_closeDetail()',
          ],
          ['lockScroll', 'true', '详情打开期间锁定页面滚动，关闭后恢复原值'],
          ['restoreFocus', 'true', '关闭后把焦点恢复到打开前的元素'],
        ],
      },
      {
        type: 'code',
        title: '详情配置示例（放在点击事件中）',
        text: `await GM_openDetail({
  width: '90%',
  height: '82%',
  radius: 16,
  resizable: true,
  // 仅在需要宿主标题栏拖拽与统一标题按钮时使用；默认沉浸式请省略或设 false。
  header: true,
  title: '组件设置',
  draggable: true,
  align: 'center',
  // 点击遮罩与 Esc 默认不关闭，需要时显式设为 true。
  closeOnBackdrop: false,
  closeOnEsc: false,
});
// 运行中局部更新：只改显式传入的字段。
await GM_setDetailOptions({ maskBlur: false, padding: 16, animation: false });`,
      },
      {
        type: 'code',
        title: '卡片与详情传递临时数据（放在 async 函数 / 点击事件中）',
        text: `// 卡片：打开详情时把当前内容作为 data 交给详情，不写入存储。
const offClose = GM_onDetailClose((data) => {
  if (data && typeof data === 'object') applyCardData(data);
});
await GM_openDetail({ width: 720, height: 560 }, { text: 'hello', result: '你好' });

// 详情沙箱：读取卡片传入的数据（未传时为 null）。
const initial = GM_info.detailData || {};
// 关闭时回传数据；也可以先调用 GM_setDetailData(data)，Esc / 遮罩 / 宿主关闭按钮都会携带。
await GM_closeDetail({ ...initial, text: 'world' });
// 取消监听：offClose();
// 注意：data 必须是普通 JSON，先把 Vue 响应式数组 / 对象转为普通数据。`,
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
        type: 'code',
        title: '使用共享播放器（放在 async 函数中）',
        text: `const { createPlayer } = await GM_loadLibrary('player');
// root 或自建容器须有可用宽高；不会替组件自动打开弹窗。
const player = createPlayer(root, {
  url: videoUrl,
  title: '视频',
  theme: GM_info.theme,
  settingsKey: 'playerPreferences',
});
await player.ready;
const offLayout = GM_onLayoutChange(() => {
  player.setTheme(GM_info.theme);
  player.resize();
});
GM_onDispose(offLayout);
// 提前结束时 await player.destroy()；沙箱销毁也会自动清理。`,
      },
      {
        type: 'p',
        text: '预览支持真实网络、在线库、Vue 和详情；存储使用临时本地副本，轮询缓存也是临时的。网络写请求仍会真实执行。停用、删除或重新运行时执行清理；调整尺寸不重启脚本；关闭详情会销毁详情沙箱，卡片继续运行。',
      },
      { type: 'h3', text: '内置 UI：普通 HTML 与 Vue 共用' },
      { type: 'p', text: 'GM_ui 无需下载、无需 Vue。register() 注册 xt-button、xt-input、xt-select、xt-switch、xt-dialog，直接在 HTML 中声明。自动跟随宿主深浅主题；样式隔离在 Shadow DOM，弹窗和下拉菜单限制在当前 iframe 视口内。后台上下文不可用。' },
      {
        type: 'table', head: ['控件', '常用属性与事件'],
        rows: [
          ['xt-button / XButton', 'variant="primary|danger|ghost"、disabled；click。默认普通按钮；type="submit|reset" 可触发外层表单。'],
          ['xt-input / XInput', 'value / v-model、type、placeholder、disabled、readonly；input/change。'],
          ['xt-select / XSelect', 'value / v-model；option 子节点或 options=[{value,label,disabled?,group?,font?}]；change。单选，支持键盘、长列表和动态选项。'],
          ['xt-switch / XSwitch', 'checked / v-model、disabled；change。'],
          ['xt-dialog / XDialog', 'open / v-model、title、width（像素）；默认内容与 footer 插槽；showModal()/close()；close 事件。'],
        ],
      },
      {
        type: 'code', title: '不用 Vue：声明标签即可使用',
        text: `GM_ui.register();
root.innerHTML = '<xt-select id="view" label="默认视图"><option value="grid">网格视图</option><option value="list">列表视图</option></xt-select><xt-button variant="primary">确定</xt-button>';
root.querySelector('#view').onchange = event => {
  GM_ui.message.success('当前选择：' + event.target.value);
};`,
      },
      { type: 'p', text: 'HTML 控件通过元素的 value、checked、open 属性读取或更新；input/change 还提供 event.detail.value。布尔 HTML 属性以是否存在表示真假，不要写 disabled="false"。设置 label 提供可访问名称。输入值由业务读取，除 enhance 保留的原生 select 外，不自动加入 FormData；配置仍通过 GM_cloudStorage 保存。' },
      {
        type: 'code', title: 'Vue：声明 @require vue3，安装后直接 v-model',
        text: `// ==UserScript==
// @name 官方 UI 示例
// @description 使用官方单选框切换视图
// @require vue3
// ==/UserScript==
const app = Vue.createApp({
  setup() {
    const view = Vue.ref('grid');
    const choices = [{value:'grid',label:'网格视图'},{value:'list',label:'列表视图'}];
    return {view, choices};
  },
  template: '<XSelect v-model="view" :options="choices" label="默认视图" />'
});
app.use(GM_ui).mount(root);
GM_onDispose(() => app.unmount());`,
      },
      { type: 'p', text: '已有普通脚本可调用 GM_ui.enhance(container)，增强原生单选 select；保留原值、表单、input/change 和动态选项，返回撤销函数。设置 select.value/selectedIndex 会同步界面；组件销毁自动撤销。multiple 或 size > 1 的选择器保持原样。Vue 使用 XSelect，避免增强 Vue 管理的 DOM。' },
      { type: 'p', text: 'Vue 的 @input / @change 接收值本身，不是原生 Event；XSelect 的 options 值为数字时返回数字，普通 HTML 的 value 为字符串。XSwitch 返回布尔值。字段集 disabled 不穿透 Shadow DOM，Vue 控件应显式传入 :disabled；enhance 会同步原生 select 所在字段集的禁用状态。' },
      { type: 'p', text: 'XDialog 使用布尔 v-model 管理开关，footer 插槽放确认/取消操作；关闭按钮与 Esc 只关闭对话框。删除、提交等业务操作应放在确认按钮处理函数中。卡片的详情外壳仍通过 GM_openDetail 打开，xt-dialog 只用于当前 iframe 内的确认和辅助弹层。' },
      { type: 'code', title: '已有 HTML 单选框：保留原配置和事件', text: `const stopEnhancing = GM_ui.enhance(root);
// root 内后续创建的单选框也会自动增强；不改配置键或读写逻辑。
// 提前移除整块界面时可以调用 stopEnhancing()；宿主销毁时会自动清理。` },
      { type: 'p', text: '官方 UI 自动跟随宿主主题。通过容器 CSS 变量 --xt-ui-accent、--xt-ui-bg、--xt-ui-text、--xt-ui-line、--xt-ui-font 调整风格；使用 xt-select::part(control) 等公开 part 调整尺寸，普通后代选择器不能进入 Shadow DOM。容器仍须 min-width:0、min-height:0，并在 320×240 和窄 iframe 验证。迁移只替换通用 UI，保留配置键、读取失败保护、业务缓存及正文存储。' },
      { type: 'h3', text: '消息、通知与加载提示' },
      {
        type: 'code', title: '普通脚本和 Vue 使用相同调用',
        text: `GM_ui.message.success('保存成功');
GM_ui.message.error('保存失败，请重试');
const notice = GM_ui.notification({title:'任务完成', message:'已处理 12 个文件', duration:4500});
notice.update({message:'已处理 13 个文件'});
notice.close();
const loading = GM_ui.loading('正在读取…');
try {
  // await 你的异步操作
  loading.update('正在整理…');
} finally {
  loading.close();
}`,
      },
      { type: 'p', text: 'message 接受字符串或 {message,type,duration}，也提供 success/error/warning/info；notification 额外支持 title。duration 单位毫秒，message 默认 3000、notification 默认 4500，0 表示手动关闭。loading 默认持续显示，须在 finally 中关闭。三者返回 {update,close}，销毁自动清理；纯文本渲染，不阻塞操作、不抢焦点。提示仅在当前组件内显示，不是系统通知或跨页面数据消息。' },
    ],
  },
  {
    id: 'storage',
    title: '4. GM_cloudStorage 配置存储（强制规范）',
    blocks: [
      {
        type: 'p',
        text: '所有组件配置归属唯一配置文档，只能通过 GM_cloudStorage 访问自身区域。登录、离线或网络变化不改变调用路径；不维护第二份权威副本，也不替换整份文档。GM_storage 仅保存与配置隔离的本地业务数据。',
      },
      {
        type: 'p',
        text: '配置获取、发送、重试和服务端交互由宿主处理，不公开内部时序、协议或端点。组件不得直接调用配置云接口、读取宿主令牌、自行定时同步或提供「立即同步」。保存成功仅表示本地保存完成。',
      },
      {
        type: 'table',
        head: ['配置方法', '返回与行为'],
        rows: [
          ['GM_cloudStorage.getItem(key)', 'Promise<JSONValue>；读取本组件配置副本，缺失返回 null。'],
          ['GM_cloudStorage.setItem(key, value)', 'Promise<void>；保存普通 JSON，成功仅表示本地保存成功。'],
          ['GM_cloudStorage.removeItem(key)', 'Promise<void>；删除本组件配置键，键不存在时无操作。'],
          ['GM_cloudStorage.keys()', 'Promise<string[]>；列出本组件配置键，不保证顺序。'],
          ['GM_cloudStorage.onChange(callback)', '同步返回取消监听函数；回调接收 { key, remote }，收到所需键或 key=null 后重新读取。'],
        ],
      },
      {
        type: 'list',
        items: [
          'key 为字符串，value 为普通 JSON；禁止函数、BigInt、循环引用及 Vue 响应式代理。异步操作使用 await/try-catch，失败保留现有配置和界面。',
          '先注册 onChange，再读取初值；注册时不回调。通知仅用于回读，remote 不是上传回执，不能据此推断云端状态。异步回读不得覆盖较新编辑，回调不得无条件写回。',
          '默认值只初始化缺失项；读取失败不等于缺失，不以空值或默认值覆盖用户选择。',
          '组件与当前 SDK 配套交付，正式 1.x.x 前不维护旧宿主分支、存储别名或配置回退；数据迁移仍须保留原数据，接收确认后才能清理旧副本。',
        ],
      },
      {
        type: 'table',
        head: ['类别', '存储边界'],
        rows: [
          ['配置', '天气选城、新闻订阅/排序/布局、电影偏好、备忘录显示与编辑偏好、缓存有效期：使用 GM_cloudStorage。'],
          [
            '业务数据',
            '新闻条目、榜单目录、天气响应、影片列表、缓存内容与取数时间：使用独立业务接口或本地业务缓存，禁止写入 GM_cloudStorage。',
          ],
          ['备忘录正文', '条目、标题、正文及时间戳通过专用数据接口保存，不进入配置或公共默认文档。'],
          ['共享 IP 城市', '只读 GM_getLocation() 获取，自动城市不写入 GM_cloudStorage，也不另建定位缓存；手动选城与自动定位开关属于配置。'],
          ['附带配置的业务响应', '配置与数据明确分区，由宿主配置层处理；不得整包写入配置，不以迟到响应或缺失字段覆盖、清空用户编辑。'],
        ],
      },
      {
        type: 'p',
        text: '验收须覆盖多实例隔离、离线读写、通知回读、默认值保护、并发编辑及读取失败。配置与业务数据未隔离的组件不得发布。',
      },
    ],
  },
  {
    id: 'poll',
    title: '5. GM_poll：定时请求与缓存',
    blocks: [
      { type: 'p', text: '每个组件只注册一个逻辑 poll。多个业务接口须在同一 load({signal}) 中按需请求并返回单个 JSON 对象，由 onData 分配至各展示区域；不得为每个接口或榜单各建 poll。旧组件须同步改造，官方组件无豁免。' },
      {
        type: 'p',
        text: '每个组件可独立设置业务数据缓存有效期：cacheTtlMs 等偏好属于配置，须通过 GM_cloudStorage 读取并校验后作为 GM_poll.interval。当前默认天气两小时、新闻四小时；这些是业务数据刷新规则，不是配置发送规则。网络响应缓存不进入配置文档。',
      },
      {
        type: 'p',
        text: '天气类数据不得在每次显示卡片或打开详情时请求接口。GM_poll(options) 将取数函数交由框架统一调度，返回 { refresh, stop }；框架负责本地缓存、到期检查、失败重试与重开恢复，脚本负责请求、数据校验及渲染。',
      },
      {
        type: 'table',
        head: ['参数', '说明'],
        rows: [
          ['key', '本组件缓存标识；城市、单位或数据结构改变时使用新 key。'],
          ['interval / retryInterval', '正有限毫秒数；更新间隔 / 失败重试间隔，后者默认等于 interval。最低均为 3600000（1 小时）；较小正数自动提高并在开发者控制台提示作者修改，0、负数、NaN、Infinity 仍报错。'],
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
        text: 'refresh() 返回 Promise<void>，未到期使用缓存；refresh({force:true}) 仅允许真实点击或键盘事件触发的手动强制请求，不能由定时器调用；失败需 catch。stop() 取消任务和请求、保留缓存，旧句柄不可重新启动。每个组件实例最多一个逻辑 poll 任务。同一运行实例同 key 重复调用返回原句柄，不替换回调；注册第二个不同 key 显式报错。更换城市先 stop，再用新 key 注册。同源标签页、详情与后台的同 key 注册接入同一逻辑任务；其他视图仍持有旧 key 时不能同时注册新 key。不同组件实例互不占用名额。',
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
        text: 'interval/retryInterval 单位均为毫秒，最低 1 小时；正数低于下限自动提高并提示，非法值仍报错。缓存按“组件实例 + key”隔离，updatedAt 为上次成功时间。框架保留绝对 nextRunAt，不以页面启动时间重新倒计时；成功保存后才通知新数据。浏览器关闭时不后台运行。支持 Web Locks 的浏览器由宿主跨标签页串行取数，并在锁内回读共享缓存，避免重复到期请求；不支持 Web Locks 的环境仅保证当前页面内任务名额与调度。',
      },
      {
        type: 'p',
        text: '普通 refresh() 遵循缓存和重试时间；真实用户点击或键盘操作中的 refresh({force:true}) 才忽略等待，同一次手势只能使用一次。有进行中的请求时共用请求，手动调用失败会拒绝 Promise，调用方需 catch。stop() 可重复调用，旧句柄随后 refresh 会拒绝为 AbortError；需要重新运行时重新注册。',
      },
      {
        type: 'h3',
        text: '可直接运行的纯 JavaScript 示例',
      },
      {
        type: 'p',
        text: '须填写真实天气接口，约定返回摄氏温度 {"temp":26,"condition":"多云"}。“刷新”在有效期内使用缓存，“强制刷新”立即请求；未配置接口时不发送请求。',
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
    retryInterval: 60 * 60 * 1000,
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
        text: '卡片显示杭州温度与天气，点击打开详情；详情显示更新时间，支持强制刷新、摄氏/华氏单位切换与返回。关闭详情后卡片保留最新单位，调整尺寸不重新加载数据。',
      },
      {
        type: 'p',
        text: '单位偏好经 GM_cloudStorage 保存并监听配置变化；读取失败不写默认值。天气由 GM_poll 独立缓存。GM_fetch 获取数据，GM_info / GM_onViewChange 驱动视图，GM_openDetail / GM_closeDetail 控制弹窗，GM_onDispose 卸载 Vue 并触发任务清理。',
      },
      {
        type: 'p',
        text: '填入与上一例同结构的接口即可运行；未配置接口时仍可预览卡片、详情与设置，不生成模拟数据。单位转换复用同一份摄氏缓存，无需更换 key 或重新请求；更换城市或数据结构时须停止旧任务并使用新 key。',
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
    let task, alive = true, preferencesReady = false, preferenceRevision = 0;
    let stopPreferences = () => {};
    // 每个沙箱独立持有状态，单位转换使用当前沙箱已缓存的天气。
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
      if (saving.value || !preferencesReady || !['C', 'F'].includes(next)) return;
      ++preferenceRevision;
      saving.value = true;
      try {
        await GM_cloudStorage.setItem('unit', next);
        if (alive) { unit.value = next; error.value = ''; }
      } catch (reason) { showError(reason); }
      finally {
        if (alive) { saving.value = false; event.target.value = unit.value; }
      }
    }

    // 配置回读不能覆盖更新的用户选择，失败不写默认值。
    async function readUnit() {
      const revision = ++preferenceRevision;
      try {
        const saved = await GM_cloudStorage.getItem('unit');
        if (!alive || revision !== preferenceRevision) return;
        unit.value = ['C', 'F'].includes(saved) ? saved : 'C';
        preferencesReady = true;
      } catch (reason) {
        if (!alive || revision !== preferenceRevision) return;
        preferencesReady = false;
        showError(reason);
      }
    }
    // 初始化监听与配置；天气缓存由 GM_poll 独立管理。
    onMounted(async () => {
      stopPreferences = GM_cloudStorage.onChange(event => {
        if (event.key == null || event.key === 'unit') void readUnit();
      });
      await readUnit();
      if (!alive || !WEATHER_URL) return;
      task = GM_poll({
        key: 'weather:hangzhou:celsius:v1',
        interval: 2 * 60 * 60 * 1000,
        retryInterval: 60 * 60 * 1000,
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
    // 当前沙箱销毁时停止任务与监听；关闭详情只销毁详情沙箱。
    onBeforeUnmount(() => { alive = false; task?.stop(); unwatchView(); stopPreferences(); });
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
        text: '初始化时读取单位，保存确认后更新状态，并通过 GM_cloudStorage.onChange 回读本地配置。读取失败不写默认值，天气缓存保持独立；不得在视图切换回调中重复挂载应用或启动轮询。',
      },
    ],
  },
  {
    id: 'render-crawler',
    title: '7. GM_renderPage：无感页面采集（爬虫）',
    summary:
      '目标页由 JS 渲染、GM_fetch 拿不到数据时，用 GM_renderPage 在隐藏框架中真实加载并只读提取结构化数据；不打开可见页面、不经过服务端。',
    blocks: [
      {
        type: 'p',
        text: 'GM_renderPage 默认 mode:"hidden"：在宿主扩展页创建屏幕外、不可见、无交互的隐藏 iframe（sandbox 禁止弹窗、顶层跳转与模态框），加载目标页并等待 JS 渲染完成后，宿主通过 chrome.scripting 在隔离世界按 extract 规则只读提取文本、属性或受限 HTML，随后立即移除。不新建标签页或窗口，不抢占焦点；网页版与预览不可用。',
      },
      {
        type: 'table',
        head: ['options 参数', '说明'],
        rows: [
          [
            'mode',
            '默认 "hidden"（隐藏框架）；可显式传 "tab" 后台非激活标签页或 "window" 最小化非聚焦弹窗，仅用于兼容禁止被 iframe 嵌入的站点。',
          ],
          ['waitFor', '可选，选择器字符串或最多 8 个选择器的数组；命中任一即视为渲染就绪。未填写时等待页面 load 完成。'],
          ['timeout / delay', 'timeout 1000–30000 毫秒，默认 15000；delay 0–5000 毫秒，就绪后额外等待，默认 0。'],
          ['signal', '可选 AbortSignal，与 GM_poll 的 load({signal}) 透传，取消时立即移除隐藏框架。'],
          [
            'extract',
            '必填。顶层最多 16 个字段；单值规则 {selector, mode?:"text"|"attr"|"html", attr?, all?, limit?}；列表规则 {selector, fields:{...}, all?（默认 true）, limit?}。limit 1–50，默认 20；attr 不能读事件属性。',
          ],
        ],
      },
      {
        type: 'p',
        text: '推荐流程：① 在开发者工具中选取稳定的容器/列表项/字段选择器，优先 data-* 或语义类名；② 以最小规则验证提取；③ 用 waitFor 等待关键节点，懒加载页适当加 delay；④ 置于 GM_poll.load({signal})，设置合理 interval 与 retryInterval，在 onData/onError 更新界面并保留旧数据；⑤ 归一化并校验后用 textContent 或 Vue 插值渲染，禁止直接拼 HTML。返回 { url, title, mode, data }。',
      },
      {
        type: 'code',
        title: '无感采集示例（纯 JavaScript，复制后可直接运行）',
        text: `// ==UserScript==
// @name 百度热搜采集示例
// @description 用 GM_renderPage 在隐藏框架中采集百度热搜，不打开标签页或弹窗
// @category 资讯
// @size 2x4
// @version 1.0.0
// @author 作者
// ==/UserScript==

const TARGET_URL = 'https://top.baidu.com/board?tab=realtime&sa=pc_index_homepage_all&source=hotsearch_card_searcha';
const EXTRACT = {
  items: {
    selector: '[data-rank-list] > div',
    limit: 20,
    fields: {
      title: { selector: '[data-rank-title-text]' },
      url: { selector: '[data-rank-body]', mode: 'attr', attr: 'href' },
      desc: { selector: '[data-rank-desc]' },
      hot: { selector: '[data-rank-count] > div:first-child' },
    },
  },
};

GM_addStyle('#root{height:100%;box-sizing:border-box;overflow:auto;padding:.75em;display:flex;flex-direction:column;gap:.5em}ol{margin:0;padding-left:1.4em}li{line-height:1.5}button{font:inherit;align-self:flex-start}');
root.innerHTML = '<button type="button" disabled>刷新</button><div role="status">正在获取热搜…</div><ol></ol>';
const button = root.querySelector('button');
const status = root.querySelector('[role="status"]');
const list = root.querySelector('ol');

async function fetchHotList(signal) {
  const result = await GM_renderPage(TARGET_URL, {
    mode: 'hidden', // 默认无感方案：隐藏 iframe，不新建标签页/窗口，不抢焦点
    waitFor: '[data-rank-list] [data-rank-title-text]',
    timeout: 20000,
    delay: 150,
    signal,
    extract: EXTRACT,
  });
  const raw = Array.isArray(result?.data?.items) ? result.data.items : [];
  const items = raw
    .filter((item) => item && typeof item.title === 'string' && item.title.trim())
    .map((item) => ({
      title: item.title.trim(),
      url: typeof item.url === 'string' ? item.url : '',
      hot: typeof item.hot === 'string' ? item.hot.trim() : '',
    }))
    .slice(0, 20);
  if (!items.length) throw Error('页面已加载但未匹配到条目，请检查选择器或稍后重试');
  return items;
}

const task = GM_poll({
  key: 'crawler:baidu-hot:hidden:v1',
  interval: 60 * 60 * 1000,
  retryInterval: 60 * 60 * 1000,
  async load({ signal }) {
    return fetchHotList(signal);
  },
  onData(items, info) {
    list.textContent = '';
    for (const item of items) {
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.textContent = item.title;
      link.href = item.url || '#';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      li.append(link);
      if (item.hot) li.append('（' + item.hot + '）');
      list.append(li);
    }
    button.disabled = false;
    status.textContent = (info.stale ? '旧缓存，等待更新' : info.fromCache ? '本地缓存' : '已更新') + ' · ' + new Date(info.updatedAt).toLocaleTimeString();
  },
  onError(error) {
    button.disabled = false;
    status.textContent = '获取失败：' + String(error?.message || error) + (list.children.length ? '（显示上次数据）' : '');
  },
});

button.onclick = () => {
  button.disabled = true;
  task.refresh({ force: true }).catch((error) => {
    button.disabled = false;
    status.textContent = '刷新失败：' + String(error?.message || error);
  });
};
GM_onDispose(() => task.stop());`,
      },
      {
        type: 'h3',
        text: '翻页、搜索词与常见问题',
      },
      {
        type: 'list',
        items: [
          '搜索词、页码等作为 URL 查询参数传入；切换条件必须先 stop 旧任务，再使用新 GM_poll key 注册，避免占用第二个任务或让旧结果覆盖新条件。',
          '多页采集须按顺序请求并在页间留出延迟，或等用户点击“加载更多”后再采集；不得在卡片初始化时批量抓取大量页面。',
          '目标站点必须允许被 iframe 嵌入；如返回 X-Frame-Options 或 CSP frame-ancestors 禁止嵌入，隐藏模式会超时并提示，可显式改用 mode:"tab" 或 "window" 兼容（会在标签栏/任务栏短暂出现）。',
          'waitFor 未命中或结果为空：核对选择器、登录/验证码要求、地区/排序参数差异及站点改版或 A/B 测试；不得依赖带哈希的样式类名。',
          '图片无法显示通常因 CDN Referer 防盗链：渲染 img 时加 referrerpolicy="no-referrer"，或改用宿主/服务端代理；不得将带防盗链的图片地址直接写入卡片。',
          '合规：只采集公开页面，不绕过登录、验证码、付费墙和频率限制；遵守目标站点条款与 robots 规则，设置较长的刷新间隔，不采集隐私或需要账号权限的数据，不上传非必要内容到服务端。',
          'GM_renderPage 仅扩展端可用，不新增 manifest 权限项；不经过 xTab 自有服务端。完整卡片+详情模板见 https://xtab.ycwlsoft.com/dev/templates/render-crawler.js。',
        ],
      },
    ],
  },
  // 本地连接步骤集中在官网，编辑器帮助只提供任务和会话参数。
  {
    id: 'background',
    title: '8. 后台常驻与跨页面消息',
    summary: '声明 @background 后，组件入口源码可在关闭 xTab 标签页后继续运行；需要可见界面、音频或画中画时改用 GM_openPage 独立页。',
    blocks: [
      {
        type: 'p',
        text: '在组件源码头部添加 // @background（可省略值或写 true/self），同一份入口源码通过 GM_info.view === "background" 区分后台视图。后台上下文运行在浏览器会话的隐藏宿主中，关闭或刷新 xTab 标签页不影响它；每个桌面组件实例最多 1 个后台，最多同时运行 4 个组件，单条消息上限 256 KB。仅 Chromium 扩展支持，网页版、Firefox 与编辑器预览不可用。',
      },
      {
        type: 'table',
        head: ['API', '用法'],
        rows: [
          [
            'GM_backgroundConnect(options?)',
            '组件界面（card/detail/page）调用，返回 Promise<端口>。options.start 默认 true：后台未运行且已声明 @background 时自动启动。端口含 postMessage(data)（返回 Promise<后台处理函数返回值>）、onMessage(fn)（接收后台广播）、stop()、close() 与只读 state。',
          ],
          [
            'GM_onBackgroundStateChange(fn)',
            '监听后台运行状态变化，回调参数 { state: "starting"|"running"|"stopped", startedAt, error }；返回取消监听函数。',
          ],
          [
            'GM_onBackgroundMessage(fn)',
            '仅后台视图可用；接收界面消息，返回普通 JSON 或 Promise 作为回复，抛出错误会拒绝对应的 postMessage。建议在源码顶部同步注册，未注册时消息返回错误。',
          ],
          ['GM_backgroundBroadcast(data)', '仅后台视图可用；向该组件所有已连接界面广播消息，不包含回复。'],
          ['GM_jobs.register(type, handler)', '后台注册通用任务处理器；handler({data, files, signal, report, publish}) 可执行上传、转换、压缩等任务，返回普通 JSON 结果（最大 1KB）。同实例串行执行，关闭发起界面不停止任务。须声明 @background，不自动开启浏览器自启。'],
          ['GM_jobs.submit(type, data?, options?)', '界面提交任务，返回 Promise<任务ID>；data 为普通 JSON（最大64KB），options 可含 label（80字符）、metadata（512字节）、files（File/Blob数组，最多200个）。SDK分块交接文件，Promise 成功后才可安全销毁界面。未交接完成时关闭、浏览器退出或扩展更新不保证继续，组件应在交接期间拦截关闭。'],
          ['GM_jobs.list() / onChange(callback) / cancel(id)', 'list 返回任务快照数组；onChange 订阅后再读初值，回调收到最新任务数组；cancel 取消等待任务或通过 signal 合作取消运行任务。快照包含 id/type/label/metadata/status/progress/result/error；不含原始文件或输入数据。最多100个未完成任务，保留有限完成历史。浏览器/后台重启后未完成任务标记失败，不自动重放有副作用的任务。'],
          ['任务 report(progress) / publish(blob, filename)', 'report 接受普通 JSON 进度（512字节），loaded/total 若提供必须是非负数；无可计量字节时使用阶段文字。publish 将任务产生的 Blob 交给浏览器保存到默认下载目录，重名自动区分，filename 不得含路径，完成后才成功；取消或保存失败拒绝。两者是处理器上下文方法，publish 可用于任意任务的文件结果，不提供专用下载 SDK。任务配置仍使用 GM_cloudStorage，运行状态和文件不进入配置。仅 Chromium 扩展后台支持此任务 SDK。'],
          [
            'GM_onBackgroundStop(fn)',
            '仅后台视图可用；后台销毁前执行同步清理（停止计时器、保存最后状态等），不要在其中等待异步请求或调用 stop()。浏览器关闭、扩展停用/更新不保证执行。',
          ],
          [
            '后台可用能力',
            'GM_fetch、GM_storage、GM_cloudStorage、GM_user、GM_poll、GM_readFile、GM_loadLibrary（在线/包内库）与浏览器原生 DOM/定时器可用；不支持内置player播放器库、root 布局、GM_ui、GM_openDetail、GM_getCard、GM_createMedia、GM_openPage、GM_renderPage、GM_openURL、GM_openAggregateSearch 与跨页面消息。',
          ],
        ],
      },
      {
        type: 'p',
        text: '声明 @background 后，组件界面连接时即可启动后台；头部另写 @backgroundAutoStart true 表示允许随浏览器自动启动。自动启动默认关闭，须用户显式同意并开启后生效；开启后仅在浏览器启动或扩展更新时按桌面组件恢复，不恢复已暂停或已删除组件。源码或组件包版本变化将在下次对账时重启后台。删除桌面组件或草稿会停止后台并清理草稿资源，但不主动删除 GM_storage 业务数据；须保留的状态应随时保存并在后台启动时恢复。',
      },
      {
        type: 'code',
        title: '后台常驻示例：关闭 xTab 后继续记录运行时长',
        text: `// ==UserScript==
// @name 后台计时
// @description 关闭 xTab 标签页后仍继续记录运行时长
// @category 工具
// @size 2x2
// @background
// @backgroundAutoStart true
// ==/UserScript==

if (GM_info.view === 'background') {
  const startedAt = Date.now();
  GM_onBackgroundMessage(async (msg) => {
    if (msg?.type === 'status') return { startedAt, now: Date.now() };
    return null;
  });
  GM_onBackgroundStop(() => { /* 同步保存最后状态；不要等待网络 */ });
} else {
  GM_addStyle('#root{height:100%;display:grid;place-content:center;font:14px system-ui}');
  const status = document.createElement('div');
  status.textContent = '连接后台中…';
  root.append(status);
  let port;
  let timer;
  GM_onDispose(() => { clearInterval(timer); port?.close(); });
  GM_backgroundConnect().then((p) => {
    port = p;
    const tick = () => p.postMessage({ type: 'status' }).then((value) => {
      status.textContent = '已运行 ' + Math.round((value.now - value.startedAt) / 1000) + ' 秒';
    }).catch((error) => { status.textContent = error.message; });
    tick();
    timer = setInterval(tick, 1000);
  }).catch((error) => { status.textContent = error.message; });
}`,
      },
      {
        type: 'h3',
        text: '常驻独立页与跨页面消息',
      },
      {
        type: 'p',
        text: '需要可见界面、音频、画中画或用户手势时不要放在隐藏后台，应使用独立页：卡片或详情调用 GM_openPage(route?) 打开当前组件的独立标签页（GM_info.view === "page"），独立页内用 GM_setRoute(route) 切换地址栏路由，用 GM_onRouteChange(callback) 监听变化，GM_info.route 读取当前路由。关闭 xTab 标签页不影响已打开的独立页。',
      },
      {
        type: 'p',
        text: '同一组件的卡片、详情与独立页可通过 GM_pagePostMessage(data) 与 GM_onPageMessage(fn) 广播普通 JSON 消息（单条上限 256 KB）。消息只在本机同一浏览器的同组件页面间传递，不持久化、不跨设备、不进入配置或业务存储，发送方不会收到自己的广播。',
      },
      {
        type: 'code',
        title: '独立页播放器 + 卡片控制',
        text: `// ==UserScript==
// @name 在线听歌
// @description 独立页播放，关闭 xTab 不中断
// @category 娱乐
// @size 2x2
// ==/UserScript==

if (GM_info.view === 'page') {
  GM_onPageMessage((msg) => {
    if (msg?.type === 'play') document.body.dataset.state = 'playing';
  });
  document.body.innerHTML = '<button id="open">独立页播放器</button>';
} else {
  GM_addStyle('#root{height:100%;display:grid;place-content:center}');
  GM_onPageMessage((msg) => { root.dataset.reply = msg?.type || ''; });
  const button = document.createElement('button');
  button.textContent = '打开播放器';
  button.onclick = () => {
    GM_openPage('/player');
    GM_pagePostMessage({ type: 'play' });
  };
  root.append(button);
}`,
      },
      {
        type: 'list',
        items: [
          '后台视图没有桌面/详情布局，不要使用 fixed 遮罩、root 尺寸或 GM_getCard；界面与后台通过消息同步状态，在状态变化或重新连接后重新拉取完整状态。',
          'GM_poll 在后台视图持续受宿主调度，interval 与 retryInterval 最低均为 1 小时，组件各视图合计只允许一个逻辑 poll 任务；网络失败保留上次缓存，业务数据不得写入 GM_cloudStorage。',
          '浏览器关闭、扩展停用/更新或后台宿主崩溃时不保证执行 GM_onBackgroundStop；关键数据应随时保存，并在后台重新启动时从 GM_storage 恢复。',
          '自动启动会在浏览器启动后直接运行组件，默认关闭且需用户显式开启；组件应避免未经交互自动出声或执行高风险操作。',
          '组件商城会在声明了 @background 的组件卡片与详情上显示「后台运行」标记；最多同时运行 4 个后台组件。',
        ],
      },
    ],
  },
  {
    id: 'local-debug',
    title: '9. 编辑器本地调试',
    blocks: [
      {
        type: 'p',
        text: '组件编辑器「帮助」提供当前会话的 port、token、origin。该通道仅调试当前组件；全局桌面与浏览器操作使用第 12 节的 AI 桥接。源码和日志在本机传输。',
      },
      {
        type: 'h3',
        text: '启动与会话',
      },
      {
        type: 'p',
        text: '使用 Node.js 22+ 下载参考服务。PORT、TOKEN、ORIGIN 必须取自当前提示词，origin 完整匹配扩展 ID 或开发端口。服务仅监听 127.0.0.1，空闲 15 分钟退出；端口占用时核对已有进程，不终止无关服务。本地网络访问权限由用户授权。',
      },
      {
        type: 'code',
        title: '协议与参考服务',
        text: `https://xtab.ycwlsoft.com/dev/xtab-debug.md
https://xtab.ycwlsoft.com/dev/xtab-debug.mjs`,
      },
      {
        type: 'code',
        title: '启动命令',
        text: `# HTTP：无需第三方依赖
node xtab-debug.mjs --mode http --port PORT --token TOKEN --origin ORIGIN

# WebSocket：在参考文件目录安装依赖
npm install ws@8
node xtab-debug.mjs --mode websocket --port PORT --token TOKEN --origin ORIGIN`,
      },
      {
        type: 'table',
        head: ['编辑器状态', '行为'],
        rows: [
          ['已连接时关闭', '最小化到右下角；editorOpen:true，预览和命令继续。点击迷你窗恢复，editor.open 不改变最小化状态。'],
          ['未连接时关闭', '停止预览，保留草稿；同页开发命令可恢复编辑器，随后 run 或 source.set。'],
          ['断开或服务退出', '有改动时自动保存一次本机草稿；相同源码不重复保存，不自动提交审核。'],
          ['取消、保存、返回列表、切换目标或关闭页面', '旧会话结束；刷新页面或重启服务后重新打开编辑器、复制新参数。'],
        ],
      },
      {
        type: 'h3',
        text: '调试流程',
      },
      {
        type: 'list',
        ordered: true,
        items: [
          '向 http://127.0.0.1:PORT/xtab-debug/command 发送 {method,params}，携带 Authorization: Bearer TOKEN 和 Content-Type: application/json。命令表、握手与传输格式见协议文件。',
          '先读取 status；editorOpen:false 时调用 editor.open。source.get/source.set/run/view/resize 也会恢复编辑器，status/stop/事件轮询不会唤起。',
          'source.set 推送完整代码并自动预览。HTTP 202 仅表示入队；轮询 /events，等待同 id 的 result，再按 preview/version/run 检查 ready/log/error。ready 不保证异步初始化成功。',
          '用 view 切换 card/detail、resize 检查不同尺寸（80–4096px）。预览使用临时存储，但网络写请求仍真实执行。',
          '桌面复现先检查 status.desktop，再 desktop.attach 临时推送源码；事件带 preview:"desktop" 和 desktopId。desktop.detach、stop 或结束会话恢复已保存源码，attach 本身不持久化修改。',
          '保存后回读实际源码，验证桌面入口、尺寸、运行状态及刷新后的保留情况。工作副本、复制权限和审核规则见第 11 节。',
        ],
      },
      {
        type: 'note',
        title: '源码与会话保管',
        text: '保留独立源码备份；清理浏览器数据、重装或更换设备可能丢失本机草稿。token 仅用于当前会话，不得写入源码、文档、截图或云端。',
      },
    ],
  },
  {
    id: 'common-errors',
    title: '10. 常见错误',
    summary: '按实际运行环境定位错误，再验证保存、运行与交互。',
    blocks: [
      {
        type: 'p',
        text: '先定位实际出错环境：预览使用临时数据，桌面使用真实存储与布局。读取该环境错误原文，按源码版本与运行 ID 排除旧日志。',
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
            '把 Vue 的 reactive / ref 代理、函数、undefined、循环引用或 DOM 节点传给了 GM_cloudStorage 或 GM_storage。',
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
            '桌面 postMessage 报 could not be cloned',
            '传递了代理或其他不可克隆对象；预览与桌面数据来源不同。',
            '保留桌面完整错误，通过 desktop.attach 复现；GM 参数转换为普通 JSON，并核对当前宿主实现。',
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
            '静态 action 不是 detail、配置尚未确认或当前显示的是等待新尺寸画面的旧封面。',
            '确认静态 action 和配置确认状态；默认点击由宿主打开详情，组件通过 GM_info.view 初始化详情内容。',
          ],
        ],
      },
      {
        type: 'p',
        text: '修复后依次验证命令 result、运行 ready/error、真实交互及刷新持久化。异步业务数据和视觉效果需单独验证，不能由 ready 或预览成功推断。',
      },
    ],
  },
]

// 入门与最新交付规则补充，保留已有 API 锚点以兼容外部链接。
window.XTAB_WIDGET_DOC.unshift(
  ...[
    {
      id: 'quickstart',
      title: '开始：创建第一个组件',
      summary: '组件商城 → 创建组件。先使用默认计数器验证预览，再编辑自己的脚本。',
      blocks: [
        {
          type: 'list',
          ordered: true,
          items: [
            '打开组件商城，点击「创建组件」，填写名称、简介、分类和卡片尺寸。',
            '右侧编辑 JavaScript，观察左侧实时预览；检查小卡片、较大卡片和详情入口。',
            '点击「保存」保留自己的组件，或「添加到桌面」使用。公开上架需要另行提交审核。',
            '点击「资源文件」管理本机资源；ZIP 包入口与资源使用相对路径。',
          ],
        },
        {
          type: 'p',
          text: '示例：点击卡片打开详情。卡片与详情各自运行于独立沙箱，状态经显式数据传递。',
        },
        {
          type: 'code',
          title: '最小卡片与详情示例',
          text: "// ==UserScript==\n// @name 我的第一个组件\n// @description 点击卡片查看详情\n// @category 工具\n// @size 2x2\n// ==/UserScript==\nGM_addStyle('#root{height:100%;display:grid;place-content:center;gap:12px;text-align:center;padding:16px;box-sizing:border-box}button{font:inherit;padding:12px;border:0;border-radius:12px;background:#2476e8;color:white}');\nconst detail = GM_info.view === 'detail';\nconst title = document.createElement('strong');\ntitle.textContent = detail ? '这是独立的详情视图' : '你好，xTab';\nconst button = document.createElement('button');\nbutton.textContent = detail ? '返回卡片' : '打开详情';\nconst status = document.createElement('small');\nstatus.setAttribute('role', 'status');\nbutton.onclick = async () => {\n  try {\n    if (detail) await GM_closeDetail();\n    else await GM_openDetail(); // 默认沉浸式，关闭按钮由详情自行绘制\n  } catch (error) { status.textContent = error.message; }\n};\nroot.append(title, button, status);",
        },
        {
          type: 'note',
          title: '截图与使用步骤',
          text: '使用指南提供当前桌面、设置、商城和组件编辑器截图。上方「安装与使用指南」可查看完整操作流程。',
        },
      ],
    },
  ],
)
window.XTAB_WIDGET_DOC.push(
  ...[
    {
      id: 'packages',
      title: '11. 资源包与网页插件',
      blocks: [
        {
          type: 'table',
          head: ['声明 / 资源', '规则'],
          rows: [
            ['@category', '效率、生活、资讯、工具、开发、娱乐。'],
            ['@size', '行x列，均为 1–9；1x2 表示宽 2、高 1。'],
            ['@sizes', '声明额外支持尺寸，逗号或空格分隔，行x列，最多 9 个，例如 2x3,4x2；商城尺寸切换会追加这些档位并标记为「支持」。'],
            ['@match / @exclude', '允许多行，使用浏览器 match pattern；声明 @match 即成为网页插件，仅扩展可运行。'],
            ['@run-at', 'document-start、document-end、document-idle；默认 document-idle。'],
            ['ZIP 资源包', '包含 manifest.json 与入口 JS，相对路径引用资源；包及解压内容合计不超过 20 MB。'],
            ['AGENTS.MD', '新建组件必须创建于组件项目根目录，记录用户需求与规则，随组件包根目录一并发布；详见第 2 节。'],
            ['编辑器资源', '单文件不超过 5 MB、合计不超过 20 MB；本机保存，提交审核时打包。'],
          ],
        },
        {
          type: 'p',
          text: '网页插件在匹配页面的用户脚本世界运行，可操作 DOM，不能直接读取页面 JavaScript 全局变量。需要扩展用户脚本权限；网页版仅展示介绍，不提供安装或运行。安装后在匹配页面运行时，扩展图标会显示运行数量提醒，点击扩展图标可在展开面板中调整 GM_registerMenuCommand 登记的设置或在本站停用。',
        },
        {
          type: 'h3',
          text: '工作副本与审核',
        },
        {
          type: 'table',
          head: ['操作', '规则'],
          rows: [
            [
              '保存本人组件',
              '始终保存到当前浏览器的本机工作副本，与登录状态无关。已发布作品保留原作品关联，布局同步和公开更新不覆盖作者预览；编辑器与 AI 继续编辑时读取已保存的最新内容。',
            ],
            [
              '修改本人组件',
              '原地修改当前组件或本机工作稿，保留原有作品关联、实例与存储身份；打开编辑、保存、送审、再次修改始终复用同一组件。管理界面按明确关联显示一个入口：新建未提交显示草稿，已有作品修改显示未提交修改，送审后显示审核状态；正常工作稿不追加副本后缀。除非用户明确要求复制，否则不新增独立副本、不重复添加桌面实例。',
            ],
            [
              '修改他人组件',
              '开源作品必须先创建属于自己的独立副本，AI 客户端同样适用。副本保留源码和资源，使用独立实例及存储身份，不复制授权或业务数据；原作品和原实例不变。他人闭源作品禁止复制修改。副本创建一次后后续修改复用同一副本，不重复复制。',
            ],
            ['提交审核', '上传实际源码与完整资源；成功后保留本机工作副本，可继续修改并再次提交。公开展示和版本状态以服务端审核结果为准。'],
            [
              '并发与失败',
              '准备提交时发现新编辑则拒绝旧提交，需重新读取；迟到回执不覆盖较新修改。资源准备、登录或网络失败时保留已有内容，不报告提交成功。',
            ],
          ],
        },
        {
          type: 'p',
          text: '开源作品允许查看源码和下载 ZIP；闭源作品仅允许使用，作者仍可编辑自己的工作副本。新建组件默认闭源，仅当用户明确要求开源时切换为开源；已有组件沿用原有开源状态，不随默认值批量改变。组件初次下载失败可手动重试，恢复联网后也会重试。',
        },
      ],
    },
    {
      id: 'ai-bridge',
      title: '12. AI 桥接入口',
      blocks: [
        {
          type: 'table',
          head: ['入口', '适用范围'],
          rows: [
            ['组件编辑器 → 帮助', '当前组件的源码、预览与桌面联调，见第 9 节。'],
            ['设置 → AI 连接', '经用户主动开启与配对后，管理桌面组件及浏览器。'],
          ],
        },
        {
          type: 'p',
          text: 'AI 桥接的安装、身份、授权保留、协作声明、命令与结果格式统一见下列说明。按提示词 browserId 精确定位目标，任务结束主动断开会话。AI 创建组件默认闭源，除非用户明确要求开源，否则 widget.create 不开放源码；组件复制与送审遵守第 11 节；提交审核、删除或移除实例须取得用户明确同意。',
        },
        {
          type: 'code',
          title: 'AI 桥接说明',
          text: 'https://xtab.ycwlsoft.com/dev/xtab-ai.html',
        },
      ],
    },
  ],
)
