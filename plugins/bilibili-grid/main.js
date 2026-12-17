// ==UserScript==
// @name B站平铺
// @description 点击 xTab 组件图标打开 B 站平铺首页：隐藏顶部，过滤广告和直播，大卡片紧凑等高排列，50px 图标侧栏。普通访问不生效。
// @version 1.0.2
// @author 云创未来
// @category 娱乐
// @match https://www.bilibili.com/*
// @run-at document-idle
// ==/UserScript==

/* global root, GM_info, GM_addStyle, GM_openURL, GM_registerMenuCommand, GM_onDispose, GM_cloudStorage, GM_log */
;(() => {
  const entryHash = '#xtab-bilibili-grid'
  const entryURL = 'https://www.bilibili.com/' + entryHash
  const playerHash = '#xtab-bilibili-player'

  // 桌面沙箱只呈现组件图标；必须由真实点击打开带入口标记的 B 站。
  if (typeof root !== 'undefined' && GM_info.view) {
    GM_addStyle(`
      #root{width:100%;height:100%;padding:0}
      .bili-launch{box-sizing:border-box;width:100%;height:100%;border:0;border-radius:inherit;
        background:#fb7299;color:#fff;display:flex;align-items:center;justify-content:center;
        cursor:pointer;transition:background .18s}
      .bili-launch:hover{background:#f45d8c}.bili-launch:focus-visible{outline:3px solid #222;outline-offset:-5px}
      .bili-launch svg{width:60%;height:60%;max-width:76px;max-height:64px}
      @media(prefers-reduced-motion:reduce){.bili-launch{transition:none}}
    `)
    const button = document.createElement('button')
    button.className = 'bili-launch'
    button.type = 'button'
    button.title = '点击打开 B 站平铺首页；普通访问 B 站不生效'
    button.setAttribute('aria-label', '打开 B 站平铺首页')
    button.innerHTML =
      '<svg viewBox="0 0 64 52" fill="none" aria-hidden="true"><path d="m18 3 8 9m20-9-8 9M12 12h40a7 7 0 0 1 7 7v24a6 6 0 0 1-6 6H11a6 6 0 0 1-6-6V19a7 7 0 0 1 7-7Z" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><path d="M21 25v9m22-9v9" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path d="m28 38 4 2 4-2" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>'
    const open = () => GM_openURL(entryURL)
    button.addEventListener('click', open)
    root.replaceChildren(button)
    GM_onDispose(() => button.removeEventListener('click', open))
    return
  }

  // 新页面的仿抖音布局仅接受组件传入的专用标记，普通视频链接保持原版。
  if (location.hostname === 'www.bilibili.com' && /^\/(video|bangumi\/play)\//.test(location.pathname)) {
    if (location.hash !== playerHash && history.state?.__xtabBilibiliPlayer !== true) return
    const playerURL = new URL(location.href)
    // 播放页会覆盖 history.state，保留入口锚点保证刷新后仍应用所选布局。
    playerURL.hash = playerHash
    history.replaceState({ ...history.state, __xtabBilibiliPlayer: true }, '', playerURL.href)
    const page = { contentDocument: document, isConnected: true }
    compactPlayback(page)
    GM_onDispose(() => page.__xtabLayoutCleanup?.())
    return
  }
  // 仅当前历史记录保留图标入口状态，刷新可继续使用，普通新页面不会继承。
  const entryStateKey = '__xtabBilibiliGrid'
  if (location.hostname !== 'www.bilibili.com' || location.pathname !== '/') return
  if (location.hash !== entryHash && history.state?.[entryStateKey] !== true) return
  const cleanURL = new URL(location.href)
  if (cleanURL.hash === entryHash) cleanURL.hash = ''
  history.replaceState({ ...history.state, [entryStateKey]: true }, '', cleanURL.href)

  // 直接改排原始导航和卡片，保留 B 站的登录、悬停菜单、搜索及无限加载事件。
  const style = GM_addStyle(`
    .xtab-bili-grid:has(.bili-feed4) .adblock-tips{display:none!important}
    .xtab-bili-grid .bili-feed4{--xtab-rail:50px;--xtab-gap:12px;min-width:0!important;background:#f7f8fa!important;min-height:100vh}
    .xtab-bili-grid .bili-feed4 .bili-header{height:0!important;min-height:0!important;margin:0!important;padding:0!important;background:none!important}
    .xtab-bili-grid .bili-feed4 :is(.bili-header__banner,.bili-header__channel,.header-channel,.fixed-channel-shim,.recommended-swipe){display:none!important}
    .xtab-bili-grid .bili-feed4 .bili-header__bar{
      position:fixed!important;inset:0 auto 0 0!important;width:var(--xtab-rail)!important;min-width:0!important;
      height:100vh!important;box-sizing:border-box!important;padding:16px 5px 16px 6px!important;
      display:flex!important;flex-direction:column!important;align-items:stretch!important;justify-content:flex-start!important;
      gap:14px!important;background:#fff!important;box-shadow:none!important;border-right:1px solid #e8e9ed!important;z-index:1000!important}
    .xtab-bili-grid .bili-feed4 .bili-header__bar::before{content:'b';display:block;color:#fb7299;font-size:28px;font-weight:800;letter-spacing:-1.5px;line-height:38px;padding:0;text-align:center}
    .xtab-bili-grid .bili-feed4 .left-entry{display:none!important}
    .xtab-bili-grid .bili-feed4 .center-search-container{width:100%!important;min-width:0!important;max-width:none!important;margin:0!important;flex:none!important}
    .xtab-bili-grid .bili-feed4 #nav-searchform{width:100%!important;min-width:0!important;box-sizing:border-box!important;background:#f4f5f7!important;border:1px solid #e8e9ed!important}
    .xtab-bili-grid .bili-feed4 .nav-search-input{width:100%!important;min-width:0!important;color:#333!important;font-size:12px!important}
    .xtab-bili-grid .bili-feed4 .search-panel{width:340px!important;max-width:calc(100vw - 32px)!important}
    .xtab-bili-grid .bili-feed4 .right-entry{width:100%!important;min-width:0!important;margin:0!important;display:block!important;flex:none!important}
    .xtab-bili-grid .bili-feed4 .right-entry__main{display:flex!important;flex-direction:column!important;align-items:stretch!important;gap:10px!important;width:100%!important}
    .xtab-bili-grid .bili-feed4 .right-entry__item{width:100%!important;min-width:0!important;height:auto!important;margin:0!important;color:#4b4e57!important}
    .xtab-bili-grid .bili-feed4 .right-entry__item-trigger{box-sizing:border-box!important;display:flex!important;flex-direction:row!important;
      align-items:center!important;justify-content:flex-start!important;gap:14px!important;width:100%!important;height:44px!important;
      padding:0 12px!important;border-radius:10px!important;color:#4b4e57!important}
    .xtab-bili-grid .bili-feed4 .right-entry__item-trigger:hover{background:#fff0f5!important;color:#e85d8c!important}
    .xtab-bili-grid .bili-feed4 .right-entry__item :is(.right-entry__item-text,.entry-title){display:block!important;color:inherit!important;font-size:14px!important;white-space:nowrap!important}
    .xtab-bili-grid .bili-feed4 .right-entry__item :is(svg,.right-entry-icon){color:inherit!important;flex-shrink:0}
    .xtab-bili-grid .bili-feed4 :is(.header-avatar-wrap,.header-avatar-unlogin-wrap){display:flex!important;justify-content:flex-start!important;min-height:60px!important;padding:6px 12px!important;box-sizing:border-box!important}
    .xtab-bili-grid .bili-feed4 .right-entry .v-popover{left:100%!important;right:auto!important;top:0!important;bottom:auto!important;transform:none!important;margin:0!important;padding:0 0 0 12px!important}
    .xtab-bili-grid .bili-feed4 .upload-entry{margin-top:10px!important}
    .xtab-bili-grid .bili-feed4 .upload-entry :is(a,.header-upload-entry){width:100%!important;min-width:0!important;box-sizing:border-box!important}
    .xtab-bili-grid .bili-feed4 .bili-feed4-layout{width:calc(100% - var(--xtab-rail))!important;max-width:none!important;min-width:0!important;
      margin:0 0 0 var(--xtab-rail)!important;padding:16px!important;box-sizing:border-box!important}
    .xtab-bili-grid .bili-feed4 :is(.feed2,.recommended-container_floor-aside){width:100%!important;min-width:0!important;max-width:none!important;margin:0!important;padding:0!important}
    .xtab-bili-grid .bili-feed4 .recommended-container_floor-aside .container{
      display:grid!important;grid-template-columns:repeat(auto-fill,minmax(min(100%,var(--xtab-card-width,360px)),1fr))!important;
      grid-template-rows:none!important;grid-auto-rows:1fr!important;gap:var(--xtab-gap)!important;
      width:100%!important;min-width:0!important;max-width:none!important;padding:0!important;margin:0!important}
    .xtab-bili-grid .bili-feed4 :is(.feed-card,.bili-feed-card){display:block!important;grid-column:auto!important;grid-row:auto!important;
      width:100%!important;min-width:0!important;margin:0!important;padding:0!important;height:100%!important}
    .xtab-bili-grid .bili-feed4 :is(.bili-video-card,.bili-live-card){width:100%!important;height:100%!important;min-width:0!important;margin:0!important;background:#fff!important;border-radius:12px!important}
    .xtab-bili-grid .bili-feed4 :is(.bili-video-card__image,.bili-live-card__image){aspect-ratio:16/9!important;height:auto!important;padding:0!important;border-radius:12px 12px 0 0!important;overflow:hidden!important}
    .xtab-bili-grid .bili-feed4 :is(.bili-video-card__image img,.bili-live-card__image img){width:100%!important;height:100%!important;object-fit:cover!important}
    .xtab-bili-grid .bili-feed4 :is(.bili-video-card__info,.bili-live-card__info){height:80px!important;box-sizing:border-box!important;padding:8px 10px!important;margin:0!important;overflow:hidden!important}
    .xtab-bili-grid .bili-feed4 :is(.bili-video-card__info--tit,.bili-live-card__info--tit){height:40px!important;line-height:20px!important;font-size:14px!important;
      display:-webkit-box!important;-webkit-line-clamp:2!important;-webkit-box-orient:vertical!important;overflow:hidden!important;margin:0!important;font-weight:500!important}
    .xtab-bili-grid .bili-feed4 .bili-video-card__info--bottom{margin-top:7px!important}
    .xtab-bili-grid .bili-feed4 .container > :is(.floor-single-card,.load-more-anchor){margin:0!important;padding:0!important;min-height:0!important;height:100%!important;align-self:stretch!important}
    .xtab-bili-grid .bili-feed4 :is(.floor-single-card,.load-more-anchor) .floor-card{margin:0!important;padding:0!important;border:0!important;min-height:0!important;height:100%!important;box-shadow:none!important;border-radius:12px!important;overflow:hidden!important}
    .xtab-bili-grid .bili-feed4 .floor-card .layer{display:none!important}
    .xtab-bili-grid .bili-feed4 .floor-card-inner{padding:0!important;margin:0!important;height:auto!important}
    .xtab-bili-grid .bili-feed4 .floor-card .cover-container{width:100%!important;aspect-ratio:16/9!important;height:auto!important;padding:0!important;margin:0!important;border-radius:12px 12px 0 0!important;overflow:hidden!important}
    .xtab-bili-grid .bili-feed4 .floor-card .cover-shim{display:block!important;position:absolute!important;inset:0!important;width:100%!important;height:100%!important;padding:0!important;margin:0!important}
    .xtab-bili-grid .bili-feed4 .floor-card .cover{position:absolute!important;inset:0!important;width:100%!important;height:100%!important}
    .xtab-bili-grid .bili-feed4 .floor-card .info-container{height:80px!important;min-height:0!important;box-sizing:border-box!important;padding:8px 10px!important;overflow:hidden!important;gap:7px!important}
    .xtab-bili-grid .bili-feed4 .floor-card .info-container .title{height:40px!important;line-height:20px!important;margin:0!important;overflow:hidden!important;font-size:14px!important}
    .xtab-bili-grid .bili-feed4 .floor-card .info-container p{margin:0!important}
    /* 将原生换一换固定为右下角图标，保留 B 站自己的列表刷新事件。 */
    .xtab-bili-grid .bili-feed4 .feed-roll-btn{position:fixed!important;inset:auto 22px 22px auto!important;display:flex!important;margin:0!important;transform:none!important;z-index:1001!important}
    .xtab-bili-grid .bili-feed4 .feed-roll-btn .roll-btn{width:46px!important;height:46px!important;min-height:46px!important;padding:0!important;display:flex!important;align-items:center!important;justify-content:center!important;border-radius:50%!important;background:#fff!important;color:#fb7299!important;border:1px solid #eadce2!important;box-shadow:0 4px 18px #20203018!important;font-size:0!important}
    .xtab-bili-grid .bili-feed4 .feed-roll-btn .roll-btn svg{width:22px!important;height:22px!important;margin:0!important}
    .xtab-bili-grid .bili-feed4 .feed-roll-btn .roll-btn span{position:absolute!important;width:1px!important;height:1px!important;margin:-1px!important;padding:0!important;overflow:hidden!important;clip-path:inset(50%)!important;white-space:nowrap!important;font-size:12px!important}
    .xtab-bili-grid .bili-feed4 .feed-roll-btn .roll-btn:hover{background:#fff0f5!important}
    /* 播放窗居中覆盖列表，默认宽高各占视口七成，关闭后回到原滚动位置。 */
    .xtab-bili-grid .xtab-video-dialog{position:fixed;inset:auto;width:70vw;max-width:none;height:70vh;max-height:none;margin:0;padding:0;border:0;border-radius:12px;background:#18191f;color:#f5f5f7;box-shadow:0 16px 70px #0006;overflow:hidden;z-index:2147483000}
    .xtab-bili-grid .xtab-video-dialog[open]{display:flex;flex-direction:column}
    .xtab-bili-grid .xtab-video-dialog::backdrop{background:transparent;backdrop-filter:none}
    .xtab-bili-grid .xtab-video-toolbar{display:flex;flex:0 0 36px;align-items:center;gap:8px;padding:0 8px 0 14px;z-index:2;background:#25262f;border-bottom:1px solid #363741;cursor:move;touch-action:none;user-select:none;font:12px/1.4 "Microsoft YaHei",sans-serif}
    .xtab-bili-grid .xtab-video-toolbar strong{flex:1;font-weight:500;color:#c4c4ce}
    .xtab-bili-grid .xtab-video-toolbar a{color:#a6a6b0;text-decoration:none;font-size:0}
    .xtab-bili-grid .xtab-video-toolbar a::before{content:'↗';font-size:22px}
    .xtab-bili-grid :is(.xtab-video-close,.xtab-video-maximize){display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:6px;background:transparent;color:#a6a6b0;cursor:pointer;font:24px/1 sans-serif}
    .xtab-bili-grid :is(.xtab-video-close,.xtab-video-maximize):hover{background:#3c303b;color:#fb7299}
    .xtab-bili-grid .xtab-video-maximize svg{width:16px;height:16px}
    .xtab-bili-grid .xtab-video-resize{position:absolute;right:0;bottom:0;width:18px;height:18px;padding:0;border:0;background:linear-gradient(135deg,transparent 0 45%,#92929f 46% 51%,transparent 52% 62%,#92929f 63% 68%,transparent 69%);cursor:nwse-resize;touch-action:none;z-index:3}
    .xtab-bili-grid .xtab-video-dialog[data-maximized="true"]{border-radius:0}
    .xtab-bili-grid .xtab-video-dialog[data-maximized="true"] .xtab-video-resize{display:none}
    .xtab-bili-grid .xtab-video-dialog[data-gesturing="true"] iframe{pointer-events:none}
    .xtab-bili-grid .xtab-video-frame{display:block;width:100%;height:100%;flex:1;min-height:0;border:0;background:#18191f}
    /* 左侧只保留原生图标，搜索框在悬停或聚焦时展开。 */
    .xtab-bili-grid .bili-feed4 .right-entry__main{gap:6px!important}
    .xtab-bili-grid .bili-feed4 .right-entry__item-trigger{height:38px!important;padding:0!important;justify-content:center!important;gap:0!important}
    .xtab-bili-grid .bili-feed4 .right-entry__item :is(.right-entry__item-text,.entry-title,.trigger-text){display:none!important}
    /* 清除横向导航遗留偏移，让头像、搜索与各图标沿 50px 侧栏中线排列。 */
    .xtab-bili-grid .bili-feed4 :is(.header-avatar-wrap,.header-avatar-unlogin-wrap){padding:0!important;height:38px!important;min-height:38px!important;align-items:center!important;justify-content:center!important}
    .xtab-bili-grid .bili-feed4 .header-avatar-wrap > .v-popover-wrap,
    .xtab-bili-grid .bili-feed4 .header-avatar-wrap--container{width:30px!important;height:30px!important;margin:0!important;display:grid!important;place-items:center!important}
    .xtab-bili-grid .bili-feed4 .header-entry-mini{position:relative!important;inset:auto!important;transform:none!important;width:30px!important;height:30px!important;margin:0!important}
    .xtab-bili-grid .bili-feed4 .right-entry__item-trigger .trigger-icon-wrap{display:grid!important;place-items:center!important;width:20px!important;height:20px!important}
    .xtab-bili-grid .bili-feed4 .right-entry__item-trigger .trigger-icon{display:block!important;width:20px!important;height:20px!important;margin:0!important}
    .xtab-bili-grid .bili-feed4 .trigger-icon-wrap .red-num{position:absolute!important;inset:-6px -8px auto auto!important;transform:none!important;margin:0!important}
    .xtab-bili-grid .bili-feed4 .upload-entry :is(.header-upload-entry,.header-upload-entry__text){font-size:0!important;min-width:0!important;padding:0!important}
    .xtab-bili-grid .bili-feed4 .upload-entry .header-upload-entry{display:flex!important;align-items:center!important;justify-content:center!important}
    .xtab-bili-grid .bili-feed4 .upload-entry__trigger{width:100%!important;min-width:0!important;height:38px!important;padding:0!important;display:flex!important;align-items:center!important;justify-content:center!important}
    .xtab-bili-grid .bili-feed4 .upload-entry__trigger .trigger-icon{display:block!important;margin:0!important;flex-shrink:0}
    .xtab-bili-grid .bili-feed4 .center-search-container{height:38px!important;position:relative!important;z-index:2}
    .xtab-bili-grid .bili-feed4 .center-search__bar{position:absolute!important;left:0!important;width:38px!important;min-width:0!important}
    .xtab-bili-grid .bili-feed4 #nav-searchform{display:flex!important;align-items:center!important;padding:0!important;height:38px!important;min-height:38px!important}
    .xtab-bili-grid .bili-feed4 .nav-search-content{width:0!important;min-width:0!important;flex:0 1 0!important;border:0!important;padding:0!important;overflow:hidden!important}
    .xtab-bili-grid .bili-feed4 .nav-search-btn{position:static!important;inset:auto!important;transform:none!important;flex:0 0 36px!important;width:36px!important;height:36px!important;margin:0!important;padding:0!important;display:flex!important;align-items:center!important;justify-content:center!important}
    .xtab-bili-grid .bili-feed4 .center-search-container:is(:hover,:focus-within) .center-search__bar{width:min(320px,calc(100vw - 22px))!important}
    .xtab-bili-grid .bili-feed4 .center-search-container:is(:hover,:focus-within) .nav-search-content{width:auto!important;flex:1!important;padding-left:10px!important}
    /* 仅隐藏有明确广告/直播特征的卡片，保留加载占位与哨兵节点。 */
    .xtab-bili-grid .bili-feed4 .container > :is(.feed-card,.bili-feed-card,.floor-single-card,.load-more-anchor):has(a[href*="live.bilibili.com"]),
    .xtab-bili-grid .bili-feed4 .container > :is(.feed-card,.bili-feed-card):has(a[href*="cm.bilibili.com"],.bili-video-card__info--ad),
    .xtab-bili-grid .bili-feed4 .container > :is(.feed-card,.bili-feed-card):has(.bili-video-card.is-rcmd):not(:has(a[href*="/video/"],.bili-video-card__skeleton)){display:none!important}
    .xtab-bili-grid .bili-feed4 .container > :is(.feed-card,.bili-feed-card,.bili-video-card,.floor-single-card,.load-more-anchor){margin:0!important;padding:0!important;min-height:0!important;height:100%!important;align-self:stretch!important}
    @media(max-width:760px){.xtab-bili-grid .bili-feed4 .recommended-container_floor-aside .container{grid-template-columns:repeat(auto-fill,minmax(280px,1fr))!important}}
    @media(max-width:550px){.xtab-bili-grid .bili-feed4 .recommended-container_floor-aside .container{grid-template-columns:minmax(0,1fr)!important}}    @media(max-height:720px){.xtab-bili-grid .bili-feed4 .bili-header__bar{padding-top:12px!important;gap:10px!important}.xtab-bili-grid .bili-feed4 .right-entry__main{gap:2px!important}
      .xtab-bili-grid .bili-feed4 .right-entry__item-trigger{height:36px!important}}
  `)
  // 检测点跟随第一张占位卡片，避免大卡片把原生分页哨兵挤到首屏之外。
  style.textContent += `
    .xtab-bili-grid .recommended-container_floor-aside .container{position:relative!important}
    .xtab-bili-grid .recommended-container_floor-aside .container>.bili-video-card:nth-child(1 of .bili-video-card:has(.bili-video-card__skeleton)){anchor-name:--xtab-next-card}
    .xtab-bili-grid .recommended-container_floor-aside .container>.load-more-anchor{position:absolute!important;position-anchor:--xtab-next-card;top:anchor(top)!important;left:anchor(left)!important;width:1px!important;height:1px!important;visibility:hidden!important;pointer-events:none!important}
  `
  document.documentElement.classList.add('xtab-bili-grid')
  const stopFeedLoading = setupFeedLoading()
  // 布局或列表更新后通知原生加载器，不改滚动位置、不自行请求推荐接口。
  function setupFeedLoading() {
    let timer
    let stopped = false
    const schedule = () => {
      if (stopped || timer !== undefined) return
      timer = setTimeout(() => {
        timer = undefined
        if (document.visibilityState === 'hidden') return
        const anchor = document.querySelector('.recommended-container_floor-aside .load-more-anchor')
        const bounds = anchor?.getBoundingClientRect()
        if (bounds?.height > 0 && bounds.top <= window.innerHeight + 160 && bounds.bottom >= 0) {
          window.dispatchEvent(new Event('scroll'))
        }
      }, 250)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(document.documentElement, { childList: true, subtree: true })
    const resizeObserver = new ResizeObserver(schedule)
    resizeObserver.observe(document.documentElement)
    document.addEventListener('readystatechange', schedule)
    document.addEventListener('visibilitychange', schedule)
    schedule()
    return () => {
      stopped = true
      clearTimeout(timer)
      observer.disconnect()
      resizeObserver.disconnect()
      document.removeEventListener('readystatechange', schedule)
      document.removeEventListener('visibilitychange', schedule)
    }
  }
  let playback
  // 销毁整个 iframe 以停止视频与音频，关闭后返回原列表焦点。
  function closePlayback() {
    if (!playback) return
    const current = playback
    playback = undefined
    current.disposeWindow?.()
    current.frame.__xtabEscapeCleanup?.()
    current.frame.__xtabLayoutCleanup?.()
    current.frame.remove()
    current.dialog.close()
    current.dialog.remove()
    if (current.opener?.isConnected) current.opener.focus()
  }
  // 浮窗使用视口坐标并夹紧边界，最大化前记住完整矩形，恢复不重建播放器。
  function setupPlaybackWindow(dialog, toolbar, resize, maximize) {
    let bounds = {
      left: window.innerWidth * 0.15,
      top: window.innerHeight * 0.15,
      width: window.innerWidth * 0.7,
      height: window.innerHeight * 0.7,
    }
    let restored
    let maximized = false
    let gesture
    function applyBounds(next) {
      const width = Math.min(window.innerWidth, Math.max(Math.min(480, window.innerWidth * 0.7), next.width))
      const height = Math.min(window.innerHeight, Math.max(Math.min(300, window.innerHeight * 0.7), next.height))
      bounds = {
        width,
        height,
        left: Math.max(0, Math.min(next.left, window.innerWidth - width)),
        top: Math.max(0, Math.min(next.top, window.innerHeight - height)),
      }
      for (const key of ['left', 'top', 'width', 'height']) dialog.style[key] = `${bounds[key]}px`
    }
    function fitViewport() {
      applyBounds(maximized ? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight } : bounds)
    }
    function toggleMaximize() {
      endGesture()
      if (maximized) {
        maximized = false
        applyBounds(restored)
      } else {
        restored = { ...bounds }
        maximized = true
        fitViewport()
      }
      dialog.setAttribute('data-maximized', String(maximized))
      maximize.title = maximized ? '还原窗口' : '最大化窗口'
      maximize.setAttribute('aria-label', maximize.title)
      maximize.innerHTML = maximized
        ? '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M7 6V3h10v10h-3"/><rect x="3" y="7" width="10" height="10" rx="1"/></svg>'
        : '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="14" height="14" rx="1"/></svg>'
    }
    // 指针捕获配合暂时关闭 iframe 命中，拖动跨过视频区域也不会中断。
    function bindGesture(handle, mode) {
      handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || maximized || (mode === 'move' && event.target.closest('button,a'))) return
        event.preventDefault()
        gesture = { handle, mode, pointerId: event.pointerId, x: event.clientX, y: event.clientY, bounds: { ...bounds } }
        handle.setPointerCapture(event.pointerId)
        dialog.setAttribute('data-gesturing', 'true')
      })
      handle.addEventListener('pointermove', (event) => {
        if (!gesture || event.pointerId !== gesture.pointerId) return
        const dx = event.clientX - gesture.x
        const dy = event.clientY - gesture.y
        const initial = gesture.bounds
        applyBounds(
          gesture.mode === 'move'
            ? { ...initial, left: initial.left + dx, top: initial.top + dy }
            : {
                ...initial,
                width: Math.min(window.innerWidth - initial.left, initial.width + dx),
                height: Math.min(window.innerHeight - initial.top, initial.height + dy),
              },
        )
      })
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, endGesture)
    }
    function endGesture(event) {
      if (!gesture || (event && event.pointerId !== gesture.pointerId)) return
      const current = gesture
      gesture = undefined
      if (current.handle.hasPointerCapture(current.pointerId)) current.handle.releasePointerCapture(current.pointerId)
      dialog.setAttribute('data-gesturing', 'false')
    }
    bindGesture(toolbar, 'move')
    bindGesture(resize, 'resize')
    maximize.addEventListener('click', toggleMaximize)
    toolbar.addEventListener('dblclick', (event) => {
      if (!event.target.closest('button,a')) toggleMaximize()
    })
    // 无遮罩浮窗不使用 showModal，显式处理 Esc 和浏览器视口缩放。
    document.addEventListener('keydown', onPlaybackKeydown)
    window.addEventListener('resize', fitViewport)
    applyBounds(bounds)
    return () => {
      endGesture()
      document.removeEventListener('keydown', onPlaybackKeydown)
      window.removeEventListener('resize', fitViewport)
    }
  }
  function onPlaybackKeydown(event) {
    if (event.key === 'Escape' && !event.defaultPrevented && !event.target?.ownerDocument?.fullscreenElement) {
      event.preventDefault()
      closePlayback()
    }
  }
  // 原生节点保持原位，用固定布局分开视频和评论滚动，避免破坏站点事件及组件状态。
  function compactPlayback(frame) {
    if (!frame.isConnected) return
    try {
      const doc = frame.contentDocument
      if (!doc || doc.location.hostname !== 'www.bilibili.com' || !/^\/(video|bangumi\/play)\//.test(doc.location.pathname)) return
      if (doc.getElementById('xtab-player-compact')) return
      frame.__xtabLayoutCleanup?.()
      const css = doc.createElement('style')
      css.id = 'xtab-player-compact'
      // 番剧等不同结构保留原页面，避免套用视频页定位导致内容不可见。
      if (!doc.querySelector('.video-container-v1')) {
        css.textContent = '#biliMainHeader,.bili-header{display:none!important}html,body{margin:0!important}'
        ;(doc.head || doc.documentElement).append(css)
        return
      }
      css.textContent = `
        :root{--xtab-panel:clamp(360px,28vw,440px);--xtab-stage:calc(100vw - var(--xtab-panel));color-scheme:dark;
          --text1:#f1f1f4;--text2:#b9b9c3;--text3:#92929f;--text4:#777785;--text_white:#fff;
          --bg1:#202129;--bg2:#292a34;--bg3:#343540;--bg1_float:#292a34;--bg2_float:#343540;
          --line_regular:#34353f;--line_light:#2d2e38;--graph_bg_thin:#292a34;--graph_bg_regular:#343540;
          --graph_bg_thick:#41424d;--brand_blue:#fb7299;--brand_blue_rgb:251,114,153;--brand_blue_thin:#44303c;--bg1_rgb:32,33,41;--Ga1:#41424d}
        html,body,#app,#video-page-app{min-width:0!important;margin:0!important;padding:0!important;background:#18191f!important;color:var(--text1)!important}
        html,body{height:100%!important;overflow:hidden!important}
        #biliMainHeader,.bili-header,.video-tag-container,.ad-report,#bgm-entry,.video-pod-above-modules,.video-toolbar-right,.fixed-sidenav-storage{display:none!important}
        .video-container-v1,.video-container-v1>.left-container,.video-container-v1>.right-container,.right-container-inner{display:contents!important}
        .player-wrap{position:fixed!important;inset:0 auto 0 0!important;width:var(--xtab-stage)!important;height:100vh!important;margin:0!important;padding:0!important;background:#111216!important}
        #bilibili-player-placeholder{display:none!important}
        #bilibili-player{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;margin:0!important}
        #bilibili-player .bpx-docker{width:100%!important;height:100%!important}
        #bilibili-player .bpx-player-container[data-screen="normal"]{width:100%!important;height:100%!important;max-height:none!important}
        .bpx-player-container[data-screen="normal"] .bpx-player-primary-area{height:100%!important}
        .bpx-player-container[data-screen="normal"] .bpx-player-video-wrap video{object-fit:contain!important}
        .bpx-player-sending-bar{background:#18191f!important;color:var(--text2)!important;border:0!important}
        .bpx-player-container[data-screen="normal"] .bpx-player-control-bottom{opacity:1!important;visibility:visible!important}
        /* 原生可拖动进度条常驻弹幕栏上沿，播放按钮行上移留出命中区域。 */
        .bpx-player-container[data-screen="normal"] .bpx-player-control-top{top:auto!important;bottom:0!important;height:10px!important;padding:0!important;z-index:2!important}
        .bpx-player-container[data-screen="normal"] :is(.bpx-player-control-top,.bpx-player-progress-area,.bpx-player-progress-wrap){opacity:1!important;visibility:visible!important;transform:none!important}
        .bpx-player-container[data-screen="normal"] .bpx-player-progress-wrap{padding:6px 0 0!important}
        .bpx-player-container[data-screen="normal"] .bpx-player-control-bottom{position:absolute!important;inset:auto 0 10px!important;height:24px!important;margin:0!important}
        .bpx-player-container[data-screen="normal"] .bpx-player-shadow-progress-area{display:none!important}
        .bpx-player-container[data-screen="normal"] .bpx-player-state-play{display:none!important}
        .player-wrap::after{content:'';position:absolute;inset:auto 0 56px;height:200px;background:linear-gradient(transparent,#0008);pointer-events:none}
        .video-info-container{position:fixed!important;left:24px!important;bottom:86px!important;width:calc(var(--xtab-stage) - 124px)!important;height:auto!important;padding:0!important;z-index:12!important;text-shadow:0 1px 5px #000}
        .video-info-title,.video-info-title-inner{height:auto!important;margin:0!important}
        .video-info-container .video-title{height:auto!important;margin:0!important;font-size:16px!important;line-height:24px!important;color:#fff!important;white-space:normal!important;display:-webkit-box!important;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden!important}
        .video-info-meta{display:inline-flex!important;width:max-content!important;max-width:100%!important;height:24px!important;margin-top:4px!important;color:#bdbdc5!important;font-size:12px!important;anchor-name:--xtab-video-meta}
        .video-info-meta *{color:inherit!important}
        .up-panel-container{display:none!important;position:fixed!important;inset:48px 0 auto auto!important;width:var(--xtab-panel)!important;height:100px!important;box-sizing:border-box!important;z-index:12!important;margin:0!important;padding:20px 16px!important;background:#202129!important;border-left:1px solid #30313b!important}
        .up-info-container{display:flex!important;align-items:center!important;gap:10px!important;margin:0!important;height:auto!important;min-height:0!important}
        .up-info--left{flex:none!important;margin:0!important}.up-avatar,.up-avatar .bili-avatar{width:38px!important;height:38px!important}
        .up-info--right{display:flex!important;align-items:center!important;gap:16px!important;min-width:0!important;flex:1!important;overflow:visible!important}
        .up-info__detail,.up-detail,.up-detail-top{width:auto!important;max-width:none!important;flex:none!important}.up-name{width:auto!important;max-width:calc(var(--xtab-panel) - 218px)!important;flex:none!important}
        .up-name{color:#fff!important;font-size:15px!important;text-shadow:0 1px 5px #000}.up-description,.send-msg,.new-charge-btn{display:none!important}
        .up-info__btn-panel{margin:0!important}.upinfo-btn-panel{margin:0!important}.follow-btn{height:28px!important;padding:0 12px!important;min-width:0!important;width:auto!important;background:#fb7299!important;border:0!important;color:#fff!important}
        /* 按钮锚定原生元信息末尾，计数更新和窗口缩放时自动跟随，不搬动 Vue 节点。 */
        .video-toolbar-container{position:fixed!important;position-anchor:--xtab-video-meta;left:calc(anchor(right) + 16px)!important;top:anchor(top)!important;right:auto!important;bottom:auto!important;width:max-content!important;height:24px!important;padding:0!important;margin:0!important;border:0!important;z-index:13!important}
        .video-toolbar-left,.video-toolbar-left-main{display:flex!important;align-items:center!important;flex-direction:row!important;gap:18px!important;width:max-content!important;height:24px!important}
        .toolbar-left-item-wrap{width:auto!important;margin:0!important}.video-toolbar-left-item{display:flex!important;align-items:center!important;flex-direction:row!important;gap:5px!important;width:auto!important;height:24px!important;margin:0!important;color:#bdbdc5!important;text-shadow:0 1px 4px #000}
        .video-toolbar-left-item.on,.video-toolbar-left-item:hover{color:#fb7299!important}.video-toolbar-item-icon{flex:none!important;width:20px!important;height:20px!important;margin:0!important}.video-toolbar-item-text{font-size:12px!important;line-height:20px!important;margin:0!important}
        .video-toolbar-left .video-share-wrap>span{display:flex!important;align-items:center!important;width:auto!important;height:24px!important}
        #share-btn-outer{display:flex!important;flex-direction:row!important;align-items:center!important;gap:5px!important;width:auto!important;height:24px!important;min-height:0!important}.video-share-info{height:auto!important;line-height:20px!important;text-align:center!important}
        #commentapp,.video-desc-container,.rcmd-tab{position:fixed!important;inset:48px 0 0 auto!important;width:var(--xtab-panel)!important;height:auto!important;max-height:none!important;overflow:auto!important;overscroll-behavior:contain;box-sizing:border-box!important;margin:0!important;padding:18px 16px 110px!important;background:#202129!important;border-left:1px solid #30313b!important;scrollbar-width:thin;scrollbar-color:#42434e transparent;color:var(--text1)!important}
        bili-comments{font-family:"Microsoft YaHei",sans-serif;--bili-comments-font-size-content:14px;--bili-comments-line-height-content:23px;--bili-comments-font-size-title:16px}
        .video-desc-container,.rcmd-tab{display:none!important}
        html[data-xtab-panel="detail"] #commentapp,html[data-xtab-panel="related"] #commentapp{display:none!important}
        html[data-xtab-panel="detail"] .video-desc-container,html[data-xtab-panel="related"] .rcmd-tab{display:block!important}
        html[data-xtab-panel="detail"] .up-panel-container{display:block!important}
        .video-desc-container{top:148px!important}
        .video-desc-container .basic-desc-info{height:auto!important;max-height:none!important;color:var(--text2)!important;white-space:pre-wrap!important}.video-desc-container .toggle-btn{display:none!important}
        .rcmd-tab .recommend-list-v1{width:100%!important}.rcmd-tab .video-page-card-small{width:100%!important}.rcmd-tab :is(.title,.info,.playinfo){color:var(--text2)!important}
        .xtab-player-tabs{position:fixed;inset:0 0 auto auto;width:var(--xtab-panel);height:48px;box-sizing:border-box;display:flex;gap:24px;padding:0 94px 0 20px;background:#202129;border-bottom:1px solid #30313b;z-index:20}
        .xtab-player-tabs button{appearance:none;flex:none;padding:0;border:0;border-bottom:3px solid transparent;background:transparent;color:#91919e;font:500 14px/45px "Microsoft YaHei",sans-serif;cursor:pointer}
        .xtab-player-tabs button[aria-selected="true"]{color:#fff;border-bottom-color:#fb7299}.xtab-player-tabs button:focus-visible{outline:2px solid #fb7299;outline-offset:-3px}
        @media(max-width:1100px){:root{--xtab-panel:340px}.xtab-player-tabs{gap:18px;padding-left:16px}.up-info--right{gap:8px!important}.video-info-container{bottom:120px!important}.video-toolbar-container{left:anchor(left)!important;top:calc(anchor(bottom) + 6px)!important}}
        @media(max-width:760px){:root{--xtab-panel:100vw;--xtab-stage:100vw}.player-wrap{height:55vh!important}.video-info-container{bottom:calc(45vh + 120px)!important;left:12px!important}.video-toolbar-left,.video-toolbar-left-main{gap:12px!important}.xtab-player-tabs{top:55vh}.xtab-player-tabs,#commentapp,.video-desc-container,.rcmd-tab,.up-panel-container{width:100vw!important}#commentapp,.rcmd-tab,.up-panel-container{top:calc(55vh + 48px)!important}.video-desc-container{top:calc(55vh + 148px)!important}}
      `
      ;(doc.head || doc.documentElement).append(css)
      // 标签只切换原生区域的可见性，评论输入、分页和推荐链接继续使用站点逻辑。
      const tabs = doc.createElement('nav')
      tabs.className = 'xtab-player-tabs'
      tabs.setAttribute('aria-label', '视频侧栏')
      tabs.setAttribute('role', 'tablist')
      const buttons = []
      for (const [key, label] of [
        ['comments', '评论'],
        ['detail', '简介'],
        ['related', '相关推荐'],
      ]) {
        const button = doc.createElement('button')
        button.type = 'button'
        button.textContent = label
        button.setAttribute('role', 'tab')
        button.setAttribute('aria-selected', String(key === 'comments'))
        button.addEventListener('click', () => {
          doc.documentElement.setAttribute('data-xtab-panel', key)
          buttons.forEach((item) => item.setAttribute('aria-selected', String(item === button)))
        })
        buttons.push(button)
        tabs.append(button)
      }
      doc.documentElement.append(tabs)
      doc.defaultView?.scrollTo(0, 0)
      frame.__xtabLayoutCleanup = styleComments(doc)
    } catch {
      // 登录等跨域跳转交给原页面处理，不读取或修改其内容。
    }
  }
  // 评论使用多层 Shadow DOM；只补充窄栏样式，观察后续分页节点，关闭弹窗时统一释放。
  function styleComments(doc) {
    const Observer = doc.defaultView?.MutationObserver
    if (!Observer) return () => {}
    // 原站滚动时会把发布框迁出评论栏；同时覆盖文档和 Shadow DOM 内的吸底容器。
    const dockRules = `
      .bili-comments-bottom-fixed-wrapper{position:fixed;inset:auto 0 0 auto;width:var(--xtab-panel);box-sizing:border-box;z-index:30}
      .bili-comments-bottom-fixed-wrapper>div{width:100%;box-sizing:border-box;padding:12px 16px;background:#202129;border-top:1px solid #34353f}
      html[data-xtab-panel="detail"] .bili-comments-bottom-fixed-wrapper,html[data-xtab-panel="related"] .bili-comments-bottom-fixed-wrapper{display:none}
      :host-context(html[data-xtab-panel="detail"]) .bili-comments-bottom-fixed-wrapper,:host-context(html[data-xtab-panel="related"]) .bili-comments-bottom-fixed-wrapper{display:none}
    `
    const important = (value) => value.replace(/([^{};]+):([^{};]+)(?=[;}])/g, '$1:$2!important')
    doc.getElementById('xtab-player-compact').textContent += important(dockRules)
    const rules = {
      'BILI-COMMENTS-HEADER-RENDERER':
        '#navbar{margin-bottom:8px}#commentbox{position:fixed;bottom:0;right:0;width:var(--xtab-panel);box-sizing:border-box;padding:12px 16px;background:#202129;border-top:1px solid #34353f;z-index:30}' +
        dockRules,
      'BILI-COMMENT-BOX':
        '#user-avatar{display:none}#comment-area{width:100%}#editor{border-radius:10px}#emoji-popover{top:auto;bottom:100%}',
      'BILI-COMMENT-RENDERER':
        '#body{padding-left:48px;padding-top:18px}#user-avatar{left:0;top:18px;width:36px;height:36px}#ornament{display:none}.tag{background:#343540;color:#b9b9c3}',
      'BILI-COMMENT-THREAD-RENDERER': '#div{margin-left:48px;padding-bottom:10px}',
      'BILI-COMMENT-REPLIES-RENDERER': '#expander{padding-left:48px}',
      'BILI-COMMENT-ACTION-BUTTONS-RENDERER':
        ':host{flex-wrap:wrap;gap:0 12px;font-size:12px}:host>:not(:first-child){margin-left:0}button{font-size:12px;white-space:nowrap}#more{margin-left:auto;margin-right:0}',
    }
    const roots = new WeakSet()
    const observer = new Observer((records) => {
      for (const record of records) for (const node of record.addedNodes) scan(node)
    })
    function scan(node) {
      if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return
      if (node.shadowRoot && !roots.has(node.shadowRoot)) {
        const shadow = node.shadowRoot
        roots.add(shadow)
        if (rules[node.tagName]) {
          const style = doc.createElement('style')
          // adoptedStyleSheets 在普通 style 后参与层叠，覆盖声明需显式提高优先级。
          style.textContent = important(rules[node.tagName])
          shadow.append(style)
        }
        observer.observe(shadow, { childList: true, subtree: true })
        scan(shadow)
      }
      for (const element of node.querySelectorAll?.('*') || []) {
        if (element.shadowRoot) scan(element)
      }
    }
    scan(doc)
    observer.observe(doc.documentElement, { childList: true, subtree: true })
    return () => observer.disconnect()
  }
  // 弹窗加载原始播放页，保留播放器与互动功能，仅压缩布局。
  function openPlayback(url, opener) {
    closePlayback()
    const compact = playbackLayout === 'douyin'
    const dialog = document.createElement('dialog')
    dialog.className = 'xtab-video-dialog'
    dialog.setAttribute('aria-label', 'B 站视频播放窗口')
    const toolbar = document.createElement('div')
    toolbar.className = 'xtab-video-toolbar'
    const title = document.createElement('strong')
    title.textContent = '视频播放'
    const external = document.createElement('a')
    external.href = url
    external.target = '_blank'
    external.rel = 'noopener noreferrer'
    external.textContent = '在新标签页打开'
    external.title = '在新标签页打开'
    external.setAttribute('aria-label', '在新标签页打开')
    const maximize = document.createElement('button')
    maximize.className = 'xtab-video-maximize'
    maximize.type = 'button'
    maximize.title = '最大化窗口'
    maximize.setAttribute('aria-label', maximize.title)
    maximize.innerHTML =
      '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="14" height="14" rx="1"/></svg>'
    const close = document.createElement('button')
    close.className = 'xtab-video-close'
    close.type = 'button'
    close.textContent = '×'
    close.setAttribute('aria-label', '关闭播放窗口')
    close.addEventListener('click', closePlayback)
    const frame = document.createElement('iframe')
    frame.className = 'xtab-video-frame'
    frame.title = 'B 站原始播放页'
    frame.allow = 'autoplay; fullscreen; picture-in-picture'
    frame.setAttribute('allowfullscreen', '')
    frame.addEventListener('load', () => {
      if (compact) compactPlayback(frame)
      frame.__xtabEscapeCleanup?.()
      try {
        const doc = frame.contentDocument
        doc?.addEventListener('keydown', onPlaybackKeydown)
        frame.__xtabEscapeCleanup = () => doc?.removeEventListener('keydown', onPlaybackKeydown)
      } catch {
        // 跨域登录页无法绑定键盘事件，仍可使用浮窗关闭按钮。
      }
    })
    frame.src = url
    const resize = document.createElement('div')
    resize.className = 'xtab-video-resize'
    resize.title = '拖拽调整窗口大小'
    resize.setAttribute('aria-label', resize.title)
    toolbar.append(title, external, maximize, close)
    dialog.append(toolbar, frame, resize)
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault()
      closePlayback()
    })
    playback = { dialog, frame, opener, disposeWindow: setupPlaybackWindow(dialog, toolbar, resize, maximize) }
    document.documentElement.append(dialog)
    dialog.show()
    close.focus()
  }
  // 仅封面打开播放窗；白色信息区不播放，保留作者链接、操作按钮和 Ctrl/中键原生行为。
  function onCardClick(event) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    const target = event.target
    if (!target?.closest || target.closest('button,input,textarea,select,[role="button"]')) return
    const card = target.closest('.feed-card,.bili-feed-card,.floor-single-card,.load-more-anchor')
    if (!card?.closest('.recommended-container_floor-aside')) return
    const cover = target.closest('.bili-video-card__image--link,.bili-video-card__image,.cover-container')
    const anchor = target.closest('a[href]') || cover?.querySelector('a[href*="/video/"],a[href*="/bangumi/play/"]')
    if (!anchor) return
    const url = new URL(anchor.href, location.href)
    if (url.protocol !== 'https:' || url.hostname !== 'www.bilibili.com' || !/^\/(video|bangumi\/play)\//.test(url.pathname)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    // 标题本身也是原生视频链接，需同时阻止跳转，避免在新标签页播放。
    if (cover) {
      if (playbackMode === 'page') {
        if (playbackLayout === 'douyin') url.hash = playerHash
        GM_openURL(url.href)
      } else openPlayback(url.href, anchor)
    }
  }
  document.addEventListener('click', onCardClick, true)
  let playbackMode = 'popup'
  let playbackLayout = 'douyin'
  let cardWidth = 360
  const playbackChoiceRevision = { playbackMode: 0, playbackLayout: 0, cardWidth: 0 }
  let disposed = false
  let unregisterPlayback = []
  // 组件自行定义设置菜单；保存成功后再切换行为，默认沿用弹窗播放。
  function registerPlaybackSettings() {
    unregisterPlayback.forEach((remove) => remove())
    unregisterPlayback = [
      [
        'playbackMode',
        '播放页打开方式',
        {
          type: 'select',
          value: playbackMode,
          options: [
            { value: 'page', label: '新页面' },
            { value: 'popup', label: '窗口' },
          ],
        },
      ],
      [
        'playbackLayout',
        '播放页布局',
        {
          type: 'select',
          value: playbackLayout,
          options: [
            { value: 'douyin', label: '仿抖音' },
            { value: 'original', label: '原版' },
          ],
        },
      ],
      ['cardWidth', '列表卡片宽度', { type: 'number', value: cardWidth, min: 200, max: 800, step: 1, unit: 'px' }],
    ].map(([key, label, control]) =>
      GM_registerMenuCommand(
        label,
        async (value) => {
          if (control.type === 'select' ? !control.options.some((option) => option.value === value) : !validCardWidth(value)) return
          if (!await preferencesRead || disposed) return
          const revision = ++playbackChoiceRevision[key]
          await GM_cloudStorage.setItem(key, value)
          if (disposed || revision !== playbackChoiceRevision[key]) return
          if (key === 'playbackMode') playbackMode = value
          else if (key === 'playbackLayout') playbackLayout = value
          else {
            cardWidth = value
            applyCardWidth()
          }
          registerPlaybackSettings()
        },
        control,
      ),
    )
  }
  // 用最小列宽驱动自适应网格，保留等高卡片与小屏容纳能力。
  function validCardWidth(value) {
    return Number.isInteger(value) && value >= 200 && value <= 800
  }
  function applyCardWidth() {
    document.documentElement.style.setProperty('--xtab-card-width', `${cardWidth}px`)
  }
  applyCardWidth()
  registerPlaybackSettings()
  let preferencesRevision = 0
  // 读取失败不保存默认值，迟到读取也不能覆盖读取期间的用户选择。
  async function readPlaybackSettings() {
    const revision = ++preferencesRevision, choices = { ...playbackChoiceRevision }
    try {
      const [mode, layout, width] = await Promise.all([GM_cloudStorage.getItem('playbackMode'), GM_cloudStorage.getItem('playbackLayout'), GM_cloudStorage.getItem('cardWidth')])
      if (disposed || revision !== preferencesRevision) return false
      if (choices.playbackMode === playbackChoiceRevision.playbackMode) playbackMode = mode === 'page' ? 'page' : 'popup'
      if (choices.playbackLayout === playbackChoiceRevision.playbackLayout) playbackLayout = layout === 'original' ? 'original' : 'douyin'
      if (choices.cardWidth === playbackChoiceRevision.cardWidth) cardWidth = validCardWidth(width) ? width : 360
      applyCardWidth()
      registerPlaybackSettings()
      return true
    } catch (error) { GM_log('读取组件设置失败，暂不保存修改', error); return false }
  }
  let preferencesRead = readPlaybackSettings()
  const unwatchPreferences = GM_cloudStorage.onChange(event => {
    if (event.key == null || ['playbackMode','playbackLayout','cardWidth'].includes(event.key)) preferencesRead = readPlaybackSettings()
  })
  let unregister
  // 恢复时删除整张样式表；不移动、不克隆、不删除 B 站原节点。
  function cleanup() {
    disposed = true
    unwatchPreferences()
    unregisterPlayback.forEach((remove) => remove())
    unregisterPlayback = []
    stopFeedLoading()
    closePlayback()
    document.removeEventListener('click', onCardClick, true)
    document.documentElement.classList.remove('xtab-bili-grid')
    document.documentElement.style.removeProperty('--xtab-card-width')
    style.remove()
    if (unregister) unregister()
    unregister = undefined
  }
  // 只有主动恢复才撤销入口状态，页面刷新触发的卸载只清理旧 DOM。
  function restore() {
    const nextState = { ...history.state }
    delete nextState[entryStateKey]
    history.replaceState(nextState, '', location.href)
    cleanup()
  }
  unregister = GM_registerMenuCommand('恢复 B 站原样', restore)
  GM_onDispose(cleanup)
})()
