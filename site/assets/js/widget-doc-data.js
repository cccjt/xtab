/* xTab 组件开发文档：与当前运行时及 AGENTS.md 中的组件配置契约同步维护。 */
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
          [
            '返回卡片',
            '显示详情中修改后的状态，例如新温度单位；关闭详情会销毁详情沙箱，卡片继续运行；通过回传数据或显式读取存储更新卡片。',
          ],
        ],
      },
      {
        type: 'h3',
        text: '卡片的展示规范',
      },
      {
        type: 'list',
        items: [
          '卡片宽、高各支持 1–9 格，必须能适配 1×1、2×2、3×2、4×2 以及更宽档位（按宽×高计，对应 @size 的 1x1、2x2、2x3、2x4）。@size 按「行x列」声明，例如 1x2 表示高 1、宽 2；用户可在桌面继续调整。格数是桌面布局单位，不代表固定像素；用户还可调整单格大小和间距。',
          '图标最大宽度使用像素单位时，桌面会在窗口变窄时等比缩小格子与间距，最低为设置值的 0.72 倍；手机端单格为 52–76px、间距最多 20px。卡片宽度不会超过当前桌面列数，列数不足时按可用列数渲染，例如手机窄屏中的 4×2 可能按 3×2 显示。',
          '需要按尺寸切换布局时，读取 GM_getCard().layout：rows/columns 是声明行列，renderedRows/renderedColumns 是实际渲染行列，width/height 是实际像素宽高，cell/gap/rowGap 是当前格子与间距，compressed 表示是否因列数不足被压缩；GM_onLayoutChange(fn) 会在布局变化时通知。',
          '组件商城的尺寸切换固定保留 1×1、2×1、1×2 与推荐尺寸；@sizes 声明的额外尺寸追加在后并标记「支持」，未声明时只显示默认档位与推荐尺寸。',
          'root 的实际可用宽高由宿主实时更新。脚本应铺满 root，使用 flex/grid 进行自然排列与换行；不固定卡片像素宽高，不针对每种格数组合编写模板，也不依赖内容撑开宿主尺寸。',
          '小尺寸卡片保留核心指标，更多内容置于详情视图。字号与间距可同时参考容器宽、高（container-type:size + cqw/cqh）；长文字换行或省略，必要时内部滚动。',
          '连续调整尺寸只重新排版。Canvas/图表使用 ResizeObserver 重绘，不重新创建 Vue 应用、重新注册 GM_poll 或请求数据。应覆盖宽扁、窄高、长文本以及加载与失败状态。',
        ],
      },
      {
        type: 'h3',
        text: '卡片尺寸范围（宽×高，单位 px）',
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
        text: '表中为可实现的像素范围：桌面按单格 36–100px、间距 0–100px 计算；手机按单格 52–76px、间距 0–20px 计算。桌面最小值为窗口缩放到 0.72 倍且间距为 0 时，最大值为单格与间距都取上限时。实际宽高还受当前列数限制，手机表格中的最大宽度通常不能完整显示；请以 root 实际尺寸或 GM_getCard().layout 为准。其余档位按「宽 = 列数 × 单格 + (列数 − 1) × 列间距，高 = 行数 × 单格 + (行数 − 1) × 行间距」计算。',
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
          '宿主提供桌面级遮罩和响应式弹窗尺寸，并把当前视图切为 detail；宿主标题栏默认隐藏（header 默认 false），组件应在详情内自行提供关闭/返回入口。可通过 GM_openDetail 传 header:true 显示宿主标题栏，并按需配置标题、按钮、遮罩、外观、动画与关闭方式。脚本从 GM_info.view 识别当前沙箱视图，按新的容器尺寸布局；无需自行创建 fixed 遮罩或访问父页面。',
          '脚本调用 GM_closeDetail() 后回到 card；用户按 Esc、点击遮罩或（启用 header:true 时）点击宿主关闭按钮也会关闭（受 closeOnBackdrop / closeOnEsc 控制）。内层弹窗优先处理 Esc，宿主负责恢复焦点。两个方法均返回 Promise，失败应显示提示。',
          '卡片与详情是独立沙箱，各自从 GM_info.view 初始化，不共享内存状态。临时数据用 GM_openDetail(options, data) 传入详情并从 GM_info.detailData 读取；详情用 GM_closeDetail(data) 或 GM_setDetailData(data) 回传，卡片注册 GM_onDetailClose(callback) 接收，不写入存储。配置通过 GM_cloudStorage 保存，本地业务数据使用 GM_storage；临时快照不能覆盖当前配置。',
        ],
      },
      {
        type: 'p',
        text: '详情外壳由宿主适配：窄屏（≤720px）自动全屏显示；默认不显示宿主标题栏（header 默认 false），组件应在详情内自行提供关闭/返回入口，需要宿主标题栏（标题、全屏、关闭按钮）时显式传 header:true。脚本只按容器尺寸自适应，不应创建 fixed 遮罩、固定像素宽高或依赖特定屏幕尺寸。',
      },
      {
        type: 'p',
        text: '需要把详情放到独立窗口时，在卡片点击事件中调用 GM_openDetailForm(form, options, data)：form 传 "pip" 用 Document Picture-in-Picture 打开无边框画中画窗口，传 "popup" 用独立弹窗窗口，传 "dialog" 与 GM_openDetail 相同。窗口内会重新创建详情沙箱（GM_info.view 仍为 "detail"），首次尺寸按 width/height 计算并受 min/max 约束；组件仍用 GM_closeDetail(data) / GM_setDetailData(data) 回传、卡片用 GM_onDetailClose(callback) 接收，用户关闭画中画或独立窗口也会触发回传。pip / popup 仅 Chromium 扩展支持且 popup 需要用户手势，请在点击或键盘回调里直接调用；网页版、编辑器预览、Firefox 或不支持/被浏览器拦截时自动回退普通页内详情弹窗。外置窗口内只支持详情内容与关闭/回传，不支持拖动/缩放弹窗外壳。',
      },
      {
        type: 'p',
        text: '编写界面前，应先确定组件的核心摘要、详情内容、用户操作与数据来源。加载、空数据与错误应可见；刷新失败保留已有内容。桌面拖动、右键菜单和尺寸调整由宿主管理，脚本只处理自身交互。',
      },
      {
        type: 'h3',
        text: '弹窗不得超出视口（强制）',
      },
      {
        type: 'list',
        items: [
          '所有详情、确认框、抽屉和选择面板的外框宽、高都不得超过当前可用视口。组件运行在 iframe 中时，以当前 iframe / root 的可用空间为准，不使用 screen.width / screen.height 等物理屏幕尺寸。宿主详情使用 GM_openDetail，组件内的小弹层仍须自行约束。',
          '宽和高都必须有上限；边框、内边距、外边距、标题栏和定位偏移一并计算。使用 border-box，避免固定 min-width / min-height 大于视口；仅写 max-width 或给遮罩加 overflow 不能满足要求。最大化也不能越界。',
          '内容超出时在弹窗内滚动，flex/grid 正文设置 min-width:0、min-height:0。关闭/返回和确认按钮必须可见或可滚动到达，不得用 overflow:hidden 把操作入口裁掉。长文本、表格、图片和视频不得撑大外框。',
          '拖动、调整弹窗尺寸、缩小窗口或旋转屏幕后，重新限制尺寸及位置；上/下对齐的偏移不能把外框推出视口。首次打开和后续缩窗都需检查。',
          '提交前至少验证常规桌面、320×240 矮小视口、窄 iframe、长文本/长列表、深浅主题与最大化；检查外框四边、关闭/返回、确认和内部滚动，不得只测默认桌面尺寸。',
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
        text: '提交一个普通 JavaScript 文件，界面挂载到 root。头部位于源码开头，@name、@description 行必须存在且只写一次，值可以为空；名称和说明不在别处定义。',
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
        text: '@category、@size、@version、@author、@require 均可省略。@require vue3 提供 Vue 3.5.26 完整全局构建（含模板编译器），直接使用 Vue.createApp；如不使用 Vue，可移除该行。异步初始化放在 async 函数中；不支持直接运行 .vue、TypeScript、JSX、静态 import/export 或顶层 await。',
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
        text: '修改业务数据时及时保存，不等待销毁回调。GM_onDispose 用于同步卸载应用、停止自建任务和取消观察器；关闭详情会清理详情沙箱；删除、停用、重新运行或结束预览也会清理对应实例。浏览器强制结束时不保证清理回调执行。',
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
            'GM_getCard()',
            '仅卡片与详情视图可用（独立页、后台抛错），返回卡片句柄。layout 为只读布局快照：size、rows/columns（声明行列）、renderedRows/renderedColumns（实际渲染行列）、width/height、cell/gap/rowGap、compressed（编辑器预览中 cell 按容器推算、gap/rowGap 为 0）；menu/style/classList/setAttribute 用于卡片右键菜单与外观。',
          ],
          ['GM_addStyle(css)', '插入 CSS，返回 style 元素。'],
          [
            'GM_openDetail(options?, data?) / GM_closeDetail(data?)',
            '返回 Promise<void>；打开详情 / 回到卡片。第二个参数 data 为普通 JSON，不写入存储：详情用 GM_info.detailData 读取 openDetail 的 data，关闭时通过 GM_closeDetail(data) 或 GM_setDetailData(data) 回传，卡片用 GM_onDetailClose(callback) 接收。options.header 默认 false 不显示宿主标题栏，传 header:true 才显示；支持 width/height/radius/fullscreen/frame/resizable/draggable/title/showOpenPage/showFullscreen/showClose/mask/maskBlur/maskColor/background/color/border/shadow/padding/minWidth/minHeight/maxWidth/maxHeight/align/offset/animation/closeOnBackdrop/closeOnEsc/lockScroll/restoreFocus。',
          ],
          [
            'GM_openDetailForm(form, options?, data?)',
            '仅卡片视图可用，按指定形态打开详情：form 为 "dialog"（普通页内弹窗，等同 GM_openDetail）、"pip"（无边框画中画窗口）或 "popup"（独立浮出窗口）。options 与 data 同 GM_openDetail；pip / popup 仅 Chromium 扩展支持，网页版、编辑器预览、Firefox、浏览器不支持或被拦截时自动回退普通页内弹窗。详情沙箱仍按 GM_info.view === "detail" 初始化，用 GM_closeDetail(data) 或 GM_setDetailData(data) 回传，卡片用 GM_onDetailClose(callback) 接收；用户直接关闭画中画或独立窗口也会触发关闭回传。已打开详情时重复调用只更新选项、不切换形态，需关闭后重开。',
          ],
          [
            'GM_setDetailData(data)',
            '仅详情视图可用，设置关闭详情时回传给卡片的数据（Esc、点击遮罩、宿主关闭按钮也会携带），返回 Promise<void>。',
          ],
          ['GM_onDetailClose(fn)', '仅卡片视图可用，详情关闭后调用 fn(data)，接收回传数据（无数据为 null）；返回取消监听函数。'],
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
          [
            'GM_backgroundConnect(options?)',
            '返回 Promise<端口>；连接本组件后台上下文，已声明 @background 且未运行时按 options.start（默认 true）自动启动。端口提供 postMessage(data)（返回 Promise<回复>）、onMessage(fn)、stop()、close()、只读 state。后台视图与其他 API 见第 8 节。',
          ],
          [
            'GM_user()',
            '返回 Promise<{id, name, avatar} | null>；读取当前 xTab 账号，与备忘录共用登录态。访客返回 null；avatar 是可直接用于 img src 的图片地址；不返回令牌、手机号等敏感字段。',
          ],
          ['GM_openAccount()', '返回 Promise<void>；打开 xTab 登录/账号面板，用于 GM_user() 返回 null 时引导登录。'],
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
            '由非沙箱宿主代理播放 MP4 / HLS(m3u8)，返回 Promise<媒体句柄>；参数含 url、rect、type、controls、autoplay、muted、volume、title、radius，句柄支持 setRect/setVisible/setInteractive/play/pause/seek/setMuted/setVolume/load/state/on/close。',
          ],
          ['GM_fetch(url, options?)', '返回 Promise<GMResponse>；浏览器直连 HTTP/HTTPS，不需要登录，不走服务端代理。'],
          [
            'GM_renderPage(url, options?)',
            '扩展端默认在宿主页隐藏框架中等待 JS 渲染后按脚本声明规则提取数据，返回 Promise<{url,title,mode,data}>；mode 默认 hidden（隐藏框架，不新建标签页/窗口、不抢焦点），可选 tab（后台标签页）与 window（最小化窗口）兼容禁止嵌入的站点；网页版与预览不可用。',
          ],
          [
            'GM_loadLibrary(url)',
            '返回 Promise<void>；加载全局 JS 库（UMD/IIFE），await 后使用 window 上的导出。同一 URL 合并加载并只执行一次。',
          ],
        ],
      },
      {
        type: 'h3',
        text: 'GM_openDetail 详情配置项',
      },
      {
        type: 'p',
        text: '以下选项均可用于 GM_openDetail(options)、GM_setDetailOptions(options) 与 AI widget.detail.open/update 的 options；未传字段保留当前值，关闭重开或重复打开省略字段时恢复默认。数字超范围会夹紧；类型错误、未知字段或非法枚举/颜色会原子拒绝整次更新。',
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
          ['mask / maskBlur', 'true / true', '是否显示遮罩背景 / 是否启用背景模糊；mask:false 时遮罩透明但仍可点击外部区域'],
          [
            'maskColor / background / color',
            '主题默认',
            '遮罩色、弹窗背景色、文字色；支持 #rgb/#rrggbb/#rrggbbaa、rgb()/rgba()/hsl()/hsla() 或常见颜色名',
          ],
          ['border / shadow', 'false / true', '是否绘制弹窗边框 / 投影'],
          ['padding', '0', '正文区域内边距 0–120px'],
          ['minWidth / minHeight', '240 / 160', '最小尺寸 120–1920 / 80–1440px，同时约束拖拽缩放'],
          ['maxWidth / maxHeight', '视口上限', '最大尺寸 240–3840 / 120–3840px，不能小于对应 min'],
          ['resizable', 'false', '显示右下角拖拽手柄，支持鼠标/触控与方向键（10px，Shift 50px）'],
          ['draggable', 'false', '显示宿主标题栏时可拖动标题栏空白处移动弹窗，限制在视口内'],
          ['align / offset', 'center / 20', '垂直对齐 center/top/bottom；top/bottom 时距视口边缘 0–2000px'],
          ['animation', 'true', '打开时播放淡入缩放动画；false 立即显示，系统减少动效时始终关闭'],
          [
            'closeOnBackdrop / closeOnEsc',
            'true / true',
            '点击遮罩 / 按 Esc 是否关闭详情；false 禁用对应方式，仍需保留关闭按钮或调用 GM_closeDetail()',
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
  header: true,
  title: '组件设置',
  draggable: true,
  align: 'center',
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
        type: 'p',
        text: 'GM_renderPage(url, options?) 默认在宿主页隐藏跨域框架中加载目标页，等待页面 JS 渲染后，按组件脚本声明的 extract 规则只读提取节点文本、属性或 HTML，返回 { url, title, mode, data }，不创建标签页、窗口或改变焦点；隐藏框架受目标站点 X-Frame-Options/CSP frame-ancestors 限制。options 支持 mode（hidden 默认隐藏框架 / tab 后台标签页 / window 最小化窗口，后两者仅用于兼容禁止嵌入的站点）、waitFor（选择器或数组，最多 8 个）、timeout（1000–30000）、delay（0–5000）、signal 和必填的 extract。extract 每项为单值规则 { selector, mode?:"text"|"attr"|"html", attr?, all?, limit? }，或列表规则 { selector, fields:{...}, all?（默认 true）, limit? }；最多 16 个顶层字段，单层字段嵌套。结束即关闭/移除临时页面，网页版和编辑器预览不可用，不绕过登录或验证码。',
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
        text: '预览支持真实网络、在线库、Vue 和详情；存储使用临时本地副本，轮询缓存也是临时的。网络写请求仍会真实执行。停用、删除或重新运行时执行清理；调整尺寸不重启脚本；关闭详情会销毁详情沙箱，卡片继续运行。',
      },
    ],
  },
  {
    id: 'storage',
    title: '4. GM_cloudStorage 配置存储（强制规范）',
    blocks: [
      {
        type: 'p',
        text: '强制契约（2026-12-17）：所有组件需要云存储的配置信息，只使用 GM_cloudStorage 存储入口。组件只关注自身本地配置读写，不自行获取或发送配置，不根据登录或联网状态切换存储。所有组件配置属于唯一配置文档。',
      },
      {
        type: 'p',
        text: '配置获取、更新和向服务端发送的行为由宿主黑盒负责，不公开或承诺触发条件、时间、周期、内部协议和端点。组件不得通过 GM_fetch 绕过存储入口，不提供强制上传或“立即同步”操作；保存成功不代表服务端已收到。',
      },
      {
        type: 'p',
        text: '当前 SDK 已实现 GM_cloudStorage 配置入口。正式 1.x.x 前不承诺旧版宿主兼容，组件与当前 SDK 配套交付；不提供旧存储别名或配置回退。GM_storage 只保存与配置隔离的本地业务数据；GM_cloudStorage 是唯一配置开发接口。',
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
        type: 'p',
        text: 'key 为字符串，value 为普通 JSON，不可传入函数、循环引用、BigInt 或 Vue 响应式代理。监听注册时不回调；组件始终读取本地，登录与离线不改变 API 用法。异步操作应使用 await/try-catch，失败保留原显示数据，业务修改时及时保存。',
      },
      {
        type: 'p',
        text: '默认值由统一默认配置提供，只有配置缺失时才初始化；读取失败不是缺失，不能把默认值或空值写回覆盖用户配置。组件只能访问自身配置区域。',
      },
      {
        type: 'p',
        text: '先注册 onChange 再读取初值；注册时不回调。配置变化通知只用于重新读取本地配置并更新界面，不是上传回执，remote 也不能用来判断服务端状态。读取到的副本不会自动保存，异步重读不能覆盖较新的用户编辑，回调不能无条件写回形成循环。',
      },
      {
        type: 'list',
        items: [
          '天气定位偏好、新闻订阅/排序/当前榜单/布局、B站布局、电影资源站与窗口偏好、备忘录显示和编辑偏好属于配置，统一归入唯一配置文档。',
          '备忘录条目、标题、正文与时间戳属于业务数据，使用独立数据接口，不混入配置文档或公共默认配置。',
          '新闻条目、榜单目录、天气响应、影片列表等业务数据走独立接口，只使用与配置隔离的本地缓存；禁止使用 GM_cloudStorage 缓存业务数据或完整接口响应。缓存有效期是配置，缓存内容和取数时间是数据。',
          '各组件数据接口可以附带当前组件配置，但配置与数据必须明确分区，配置仍由宿主配置层归入唯一文档。禁止用缓存或迟到响应覆盖本地修改；缺失配置字段不表示清空。响应格式以对应后端契约为准。',
          '不符合强制规范的组件不得验收或发布。',
        ],
      },
    ],
  },
  {
    id: 'poll',
    title: '5. GM_poll：定时请求与缓存',
    blocks: [
      {
        type: 'p',
        text: '每个组件可独立设置业务数据缓存有效期：cacheTtlMs 等偏好属于配置，须通过 GM_cloudStorage 读取并校验后作为 GM_poll.interval。当前默认天气两小时、新闻四小时；这些是业务数据刷新规则，不是配置发送规则。网络响应缓存不进入配置文档。',
      },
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
        text: 'interval/retryInterval 单位均为毫秒，必须为正有限数。缓存按“组件实例 + key”隔离，updatedAt 为上次成功时间。框架保留绝对 nextRunAt，不以页面启动时间重新倒计时；成功保存后才通知新数据。浏览器关闭时不后台运行。目标规范要求宿主跨标签页合并同一缓存的请求，并在取数前重读共享缓存；当前实现尚未保证跨页合并，属于待改造项。',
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
        text: '示例将单位偏好通过 GM_cloudStorage 保存并监听配置变化；读取失败时不保存默认值。天气由 GM_poll 单独缓存。GM_fetch 获取天气，GM_info / GM_onViewChange 驱动视图，GM_openDetail / GM_closeDetail 控制弹窗，GM_onDispose 卸载 Vue 并触发任务清理。',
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
        text: '示例在初始化时读取单位，保存确认后更新当前状态，并用 GM_cloudStorage.onChange 回读本地配置。读取失败不写默认值，天气缓存始终独立；请勿在视图切换回调中重复挂载应用或启动轮询。',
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
        text: 'GM_renderPage 默认 mode:"hidden"：在当前扩展宿主页创建一个屏幕外、不可见且无交互的隐藏 iframe（sandbox 禁止弹窗、顶层跳转和模态框），加载目标页面并等待 JS 渲染完成后，由宿主通过 chrome.scripting 在隔离世界按组件脚本声明的 extract 规则只读提取文本、属性或受限 HTML，结束后立即移除。不新建标签页或窗口，不抢占焦点；网页版和编辑器预览不可用。',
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
        text: '推荐工作流：① 在浏览器开发者工具中选取稳定的容器/列表项/字段选择器，优先 data-* 或语义类名；② 先用最小规则验证提取；③ 用 waitFor 等关键节点出现，懒加载页面适当加 delay；④ 放入 GM_poll.load({signal})，设置合理的 interval 与 retryInterval，在 onData/onError 中更新界面并保留旧数据；⑤ 归一化与校验数据后用 textContent 或 Vue 插值渲染，禁止直接拼 HTML。返回值为 { url, title, mode, data }。',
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
  interval: 5 * 60 * 1000,
  retryInterval: 60 * 1000,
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
          '搜索词、页码等作为 URL 查询参数传入；切换条件时使用新的 GM_poll key，或先 stop 旧任务再注册新任务，避免旧结果覆盖新条件。',
          '需要多页采集时按顺序请求并在页间稍作延迟，或等用户点击“加载更多”再采集，不要在卡片初始化时批量抓取几十页。',
          '目标站点必须允许被 iframe 嵌入；如返回 X-Frame-Options 或 CSP frame-ancestors 禁止嵌入，隐藏模式会超时并提示，可显式改用 mode:"tab" 或 "window" 兼容（会在标签栏/任务栏短暂出现）。',
          'waitFor 不命中或结果为空：核对选择器、页面是否要求登录/验证码、是否存在地区/排序参数差异，以及站点是否改版或 A/B 测试；不要只依赖带哈希的样式类名。',
          '图片显示不出通常是 CDN 有 Referer 防盗链：渲染 img 时加 referrerpolicy="no-referrer"，或改用宿主/服务端代理；不要把带防盗链的图片地址直接塞入卡片。',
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
    summary:
      '声明 @background 后，组件入口源码可在关闭 xTab 标签页后继续运行；需要可见界面、音频或画中画时改用 GM_openPage 独立页。',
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
          [
            'GM_backgroundBroadcast(data)',
            '仅后台视图可用；向该组件所有已连接界面广播消息，不包含回复。',
          ],
          [
            'GM_onBackgroundStop(fn)',
            '仅后台视图可用；后台销毁前执行同步清理（停止计时器、保存最后状态等），不要在其中等待异步请求或调用 stop()。浏览器关闭、扩展停用/更新不保证执行。',
          ],
          [
            '后台可用能力',
            'GM_fetch、GM_storage、GM_cloudStorage、GM_user、GM_poll、GM_readFile、GM_loadLibrary 与浏览器原生 DOM/定时器可用；不支持 root 布局、GM_openDetail、GM_getCard、GM_createMedia、GM_openPage、GM_renderPage、GM_openURL、GM_openAggregateSearch 与跨页面消息。',
          ],
        ],
      },
      {
        type: 'p',
        text: '声明 @background 即可在组件界面连接时启动后台；头部另写 @backgroundAutoStart true 表示声明允许随浏览器自动启动；自动启动默认关闭，需用户显式同意并开启后才生效。开启后仅在浏览器启动或扩展更新时按桌面组件恢复，不恢复已暂停或已删除组件。源码或组件包版本变化会在下次对账时重启后台。删除桌面组件或草稿会停止后台并清理草稿资源，但不主动删除 GM_storage 业务数据；需要保留的状态应随时保存并在后台启动时恢复。',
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
          'GM_poll 在后台视图持续运行，请设置合理的 interval 与 retryInterval；网络失败保留上次缓存，业务数据不得写入 GM_cloudStorage。',
          '浏览器关闭、扩展停用/更新或后台宿主崩溃时不保证执行 GM_onBackgroundStop；关键数据应随时保存，并在后台重新启动时从 GM_storage 恢复。',
          '自动启动会在浏览器启动后直接运行组件，默认关闭且需用户显式开启；组件应避免未经交互自动出声或执行高风险操作。',
          '组件商城会在声明了 @background 的组件卡片与详情上显示「后台运行」标记；最多同时运行 4 个后台组件。',
        ],
      },
    ],
  },
  {
    id: 'local-debug',
    title: '9. AI 开发与本地调试',
    blocks: [
      {
        type: 'p',
        text: '打开 xTab 的自定义组件窗口后，页面自动等待本机 AI IDE 连接。展开“帮助”，点击复制图标或直接选中内容，将提示词交给 AI。提示词附带当前编辑会话的 port、token、origin；调试已连接时，关闭按钮将编辑器最小化到右下角，预览与连接继续，点击迷你窗恢复。未连接时关闭会停止预览并保留草稿，同一页面的后续开发命令可恢复。灰色呼吸灯表示等待连接，绿色表示已连接，悬停可查看详情。',
      },
      {
        type: 'note',
        tone: 'info',
        title: '脚本保存与预览',
        text: '未登录用户脚本只保存在当前浏览器，已登录用户会保存在云端。调试源码和日志在浏览器与本机服务之间传递，不经过云端；预览存储是临时副本，AI 连接断开或服务退出时，有改动的草稿会自动保存一次；新建草稿保持未发布，公开分发仍需主动提交审核。',
      },
      {
        type: 'note',
        tone: 'warning',
        title: 'AI 请自行保存组件源码',
        text: '组件草稿、预览源码与已保存内容都依赖浏览器存储：清理浏览器数据、无痕模式、重装或更新扩展、更换设备与浏览器、结束调试会话都可能丢失。AI 开发组件时必须自己保留完整源码副本，例如写入本地文件或当前工作区，并在每次修改后同步更新；不要把编辑器草稿、预览或浏览器里的版本当作唯一副本。',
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
          '每次操作前可发送 status，editorOpen 为 false 时发送 editor.open 并等待成功。source.get、source.set、run、view、resize 也会自动检查并恢复弹窗；status、stop 和事件轮询不会唤起弹窗。只有未连接时关闭才停止预览；恢复后先 run 或 source.set。已连接时关闭仅最小化，预览与命令继续运行。',
          '提交 source.set 后记录返回的 id，轮询 GET /events?after=0；后续 after 使用上次返回的 cursor，建议每 0.5–1 秒读取。',
          '等待同 id 的 result 并确认 ok，再查看对应 preview、version、run 的 ready、log、error。ready 仅表示顶层执行结束，异步初始化仍可能失败；旧版本日志不能用于验证新代码。',
          '根据日志修改源码并再次推送；通过 view 和 resize 检查卡片、详情和不同尺寸。也可在编辑器按 Ctrl/Cmd + Enter 运行，拖动代码区右下角放大输入区，拖动预览右下角调整卡片。',
          '连接断开时浏览器自动重试。取消、返回组件列表、保存成功、打开另一个编辑目标或刷新/关闭 xTab 标签页会结束旧会话；仅误关弹窗可恢复。服务进程重启时，先返回组件列表再打开自定义组件，复制新参数重建会话。结束后终止临时服务，断开时有改动的草稿自动保存一次，公开发布仍由作者主动提交。',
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
    title: '10. 常见错误',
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
          text: '示例：点击卡片打开详情。卡片和详情各自启动独立沙箱，状态通过显式数据传递。',
        },
        {
          type: 'code',
          title: '最小卡片与详情示例',
          text: "// ==UserScript==\n// @name 我的第一个组件\n// @description 点击卡片查看详情\n// @category 工具\n// @size 2x2\n// ==/UserScript==\nGM_addStyle('#root{height:100%;display:grid;place-content:center;gap:12px;text-align:center;padding:16px;box-sizing:border-box}button{font:inherit;padding:12px;border:0;border-radius:12px;background:#2476e8;color:white}');\nconst detail = GM_info.view === 'detail';\nconst title = document.createElement('strong');\ntitle.textContent = detail ? '这是独立的详情视图' : '你好，xTab';\nconst button = document.createElement('button');\nbutton.textContent = detail ? '返回卡片' : '打开详情';\nconst status = document.createElement('small');\nstatus.setAttribute('role', 'status');\nbutton.onclick = async () => {\n  try {\n    if (detail) await GM_closeDetail();\n    else await GM_openDetail({header: true, title: '我的第一个组件'});\n  } catch (error) { status.textContent = error.message; }\n};\nroot.append(title, button, status);",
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
            ['编辑器资源', '单文件不超过 5 MB、合计不超过 20 MB；本机保存，提交审核时打包。'],
          ],
        },
        {
          type: 'p',
          text: '网页插件在匹配页面的用户脚本世界运行，可以操作页面 DOM，但不能直接访问页面自身的 JavaScript 全局变量。需要扩展用户脚本权限；网页版只能查看介绍，不能安装或打开。已安装用户必须打开扩展新标签页，不能在手动打开的网站中使用扩展专属能力。',
        },
        {
          type: 'p',
          text: '开源组件允许查看源码与下载 ZIP；闭源组件只提供使用。保存后仅自己可见，提交审核并通过后才在公开商城展示。首次运行包下载失败时支持手动重试与恢复联网后重试。',
        },
      ],
    },
    {
      id: 'ai-bridge',
      title: '12. AI 连接与编辑器调试',
      blocks: [
        {
          type: 'table',
          head: ['入口', '用途'],
          rows: [
            ['组件编辑器 → 帮助', '当前脚本开发：推送代码、读取日志、调整卡片与详情预览。'],
            ['设置 → AI 连接', '开启本机桥接、配对当前浏览器，让 AI 操作 xTab 与浏览器。'],
          ],
        },
        {
          type: 'p',
          text: 'AI 连接需要用户主动开启，首次打开不自动显示引导。接入前阅读 https://xtab.ycwlsoft.com/dev/xtab-ai.html，按当前提示词的 browserId 精确匹配目标；目标离线时停止，不回退到其他浏览器。创建连接的第一次管理请求就必须上报会话 ID、实际客户端名称和大模型，配对前须指定目标 browserId，配对弹窗显示客户端/模型，身份齐全后才允许确认；客户端名称首次允许并配对成功后会保存在本机，后续同名客户端申请自动确认、不再弹窗，断开并撤销配对或重置连接会清空全部信任记录；后续请求也必须完整携带，模型无法确认时停止接入，不得留空或猜测。心跳由桥接服务维护，不需要独立心跳任务；多个 AI 客户端可以同时连接，修改前用 /client/intent 声明目标并查看其他客户端的声明，发现同一目标时先询问用户或避开。任务结束后必须主动调用 /client/disconnect 断开，不能只依赖桥接退出。',
        },
        {
          type: 'p',
          text: '编辑器调试已连接时，关闭会最小化到右下角，预览继续运行，editorOpen 仍为 true。未连接时关闭停止预览并保留草稿。断开后有改动的草稿自动保存一次；自己的已发布作品保留本机工作副本，可继续编辑并提交新版审核，布局同步和公开更新不会覆盖作者预览。编辑他人的开源组件必须先创建独立副本，自动保存只修改副本；闭源组件不允许复制修改。',
        },
        {
          type: 'note',
          title: '保护会话信息',
          text: 'port、token、origin 来自当前调试会话。不要把会话密钥写入源码、文档、截图或云端。配对与权限确认由用户完成。',
        },
      ],
    },
  ],
)
