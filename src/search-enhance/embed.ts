import { AGGREGATE_FRAME_NAME } from '../../native/aggregate-search.js'
import type { SearchEngineId, SearchEngineProfile } from './engines'
import { safeHttpUrl } from './redirect'

/** 聚合搜索列内注入的全宽样式节点 ID，便于重复执行时复用。 */
export const EMBED_STYLE_ID = 'xtab-aggregate-embed-style'

/** 判断当前文档是否运行在聚合搜索页的引擎列 iframe 中。 */
export function isAggregateFrame(win: Window = window): boolean {
  try {
    return win.name === AGGREGATE_FRAME_NAME && win.self !== win.top
  } catch {
    return false
  }
}

/** 所有嵌入列共用的满宽基础样式：解除页面最小宽度并禁止结果页横向溢出。 */
const COMMON_CSS = `
html,body{min-width:0!important;width:100%!important;max-width:none!important;overflow-x:hidden!important;}
body{margin-left:0!important;margin-right:0!important;}
img,video,iframe{max-width:100%!important;}
`

/** 必应结果页：解除 1084/1164px 固定最小宽度与 648px 结果列宽，头部搜索框和结果铺满列宽。 */
const BING_CSS = `
#b_header{min-width:0!important;width:100%!important;height:auto!important;padding:8px 8px 4px!important;box-sizing:border-box!important;overflow:visible!important;}
#b_header #sb_form{display:flex!important;align-items:center!important;gap:6px;width:100%!important;max-width:100%!important;min-width:0!important;margin:0!important;box-sizing:border-box!important;}
#b_header #sb_form .b_logoArea{flex:none!important;margin:0!important;}
#b_header #sb_form .b_searchboxForm{display:flex!important;align-items:center!important;flex:1 1 auto!important;width:auto!important;min-width:0!important;max-width:none!important;height:44px!important;margin:0!important;padding:0 4px!important;border-radius:22px!important;box-sizing:border-box!important;overflow:hidden!important;}
#b_header #sb_form .b_searchboxForm>#sb_tool_drawer,#b_header #sb_form .b_searchboxForm>#sb_clt,#b_header #sb_form .b_searchboxForm>#sbiarea{display:none!important;}
#b_header #sb_form #sb_form_q,#b_header #sb_form .b_searchbox{flex:1 1 auto!important;width:auto!important;min-width:0!important;max-width:none!important;height:40px!important;line-height:40px!important;}
#b_header #sb_form .search_arrow_icon{flex:none!important;width:36px!important;height:36px!important;}
#b_header #id_h{display:none!important;}
#b_header .b_scopebar{width:100%!important;min-width:0!important;height:auto!important;min-height:0!important;margin:4px 0 0!important;padding:0!important;box-sizing:border-box!important;overflow:visible!important;}
#b_header .b_scopebar>ul{flex-wrap:wrap!important;white-space:normal!important;height:auto!important;min-width:0!important;max-width:100%!important;}
#b_content{width:100%!important;max-width:none!important;min-width:0!important;margin:0!important;padding:0!important;box-sizing:border-box!important;}
#b_content main{width:100%!important;max-width:none!important;min-width:0!important;}
#b_results{display:block!important;width:100%!important;max-width:none!important;min-width:0!important;margin:0!important;padding:0 8px!important;box-sizing:border-box!important;}
#b_context,#b_ads,#b_ads_commercial{display:none!important;}
#b_results>li{width:100%!important;max-width:none!important;min-width:0!important;box-sizing:border-box!important;}
#b_results img,#b_results video,#b_results iframe,#b_results table{max-width:100%!important;}
#b_tween{width:100%!important;margin:0!important;padding:0 8px!important;box-sizing:border-box!important;}
`

/** 百度结果页：解除 1260px 最小宽度、固定容器与结果卡片宽度，隐藏右侧栏并去除左右留白。 */
const BAIDU_CSS = `
body{min-width:0!important;}
#wrapper,#wrapper_wrapper{width:100%!important;max-width:100%!important;min-width:0!important;margin:0!important;padding:0!important;box-sizing:border-box!important;}
#head,#head.head-min-width-1200,#head .head_wrapper,.head_wrapper{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;padding:8px 8px 0!important;box-sizing:border-box!important;transform:none!important;height:auto!important;min-height:0!important;}
#head .head_wrapper{display:flex!important;align-items:center!important;gap:6px!important;flex-wrap:nowrap!important;}
#head .head_wrapper #result_logo,#head .head_wrapper .result_logo,#head #result_logo,#head .result_logo,#head .s_logo{position:static!important;left:auto!important;top:auto!important;flex:none!important;margin:0!important;max-width:88px!important;height:auto!important;}
#head .head_wrapper .chat-input-anchor{position:static!important;left:auto!important;top:auto!important;transform:none!important;flex:1 1 auto!important;width:auto!important;max-width:100%!important;min-width:0!important;margin:0!important;padding:0!important;box-sizing:border-box!important;}
#head #u,#head #u1,#head .s-top-nav{display:none!important;}
#head .head_wrapper .s_form,#head .head_wrapper .s_form_wrapper,#head #form,#head form,#chat-input-main{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;padding-left:0!important;padding-right:0!important;box-sizing:border-box!important;}
#head .s_form_wrapper,#chat-input-main,#head .s_form{display:flex!important;align-items:center!important;gap:6px!important;flex-wrap:nowrap!important;height:auto!important;}
#head .s_form,#head .s_ipt_wr,#head form.fm .s_ipt_wr.bg,#head .s_ipt_wr.bg{flex:1 1 auto!important;width:auto!important;min-width:0!important;margin:0!important;}
#head #kw,#head .s_ipt{width:100%!important;min-width:0!important;box-sizing:border-box!important;}
#head .s_btn_wr{flex:none!important;}
.result-molecule,.result-molecule.new-pmd{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;padding-left:0!important;padding-right:0!important;box-sizing:border-box!important;}
#wrapper #s_tab,#wrapper #s_tab.s_tab,.s_tab{width:100%!important;max-width:100%!important;min-width:0!important;height:auto!important;min-height:0!important;margin-left:0!important;margin-right:0!important;padding:4px 8px!important;box-sizing:border-box!important;}
#s_tab .s_tab_inner,.s_tab_inner.s-old-tag{width:100%!important;max-width:100%!important;min-width:0!important;margin:0!important;padding-left:0!important;padding-right:0!important;display:flex!important;flex-wrap:wrap!important;align-items:center!important;box-sizing:border-box!important;}
.head_nums_cont_outer,.head_nums_cont_outer .search_tool_conter,.head_nums_cont_outer .nums,.hint_common_restop,#header_top_bar,#tsn_inner,#tsn_inner>div{position:relative!important;left:auto!important;width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;padding-left:8px!important;padding-right:8px!important;box-sizing:border-box!important;}
#tsn_inner>div>div{left:auto!important;}
#container,#container.sam_newgrid,.pc-fresh-wrapper-con #container.sam_newgrid{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;padding-left:8px!important;padding-right:8px!important;left:auto!important;right:auto!important;box-sizing:border-box!important;}
#content_right{display:none!important;}
#content_bottom{width:100%!important;max-width:100%!important;min-width:0!important;margin:0!important;padding:0 8px!important;box-sizing:border-box!important;}
#content_left,#container.sam_newgrid #content_left,.pc-fresh-wrapper-con #container.sam_newgrid #content_left,#wrapper #content_left{width:100%!important;max-width:100%!important;min-width:0!important;margin:0!important;padding:0!important;float:none!important;box-sizing:border-box!important;}
#content_left>div,#wrapper #content_left .result,#wrapper #content_left .result-op,#wrapper #content_left>.c-container,#content_left .c-group-wrapper,#content_left .c-container{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;float:none!important;box-sizing:border-box!important;}
#wrapper #content_left .result,#wrapper #content_left .result-op,#wrapper #content_left>.c-container,#content_left>div[class^="result"]{padding-left:8px!important;padding-right:8px!important;}
#content_left .c-group-wrapper{padding-left:8px!important;padding-right:8px!important;}
#content_left .c-row,#content_left [class*="c-span"]{max-width:100%!important;min-width:0!important;box-sizing:border-box!important;}
#content_left img,#content_left video,#content_left iframe,#content_left table,#content_left .new-pmd{max-width:100%!important;}
#page,#foot,#foot .foot-inner{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;padding-left:8px!important;padding-right:8px!important;box-sizing:border-box!important;}
#page #page-inner,#page>div{margin-left:0!important;padding-left:0!important;}
`

/** 谷歌结果页本身已按视口自适应，不再写入宽度/边距覆盖，避免破坏其原生单列布局。 */
const SOGOU_CSS = `
#wrapper,#container,#main,#results,.results,.search-header,.header{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;box-sizing:border-box!important;}
#main,#results,.results{padding-left:8px!important;padding-right:8px!important;}
#main .vrwrap,#results .vrwrap,.results>*{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;box-sizing:border-box!important;}
#right,#side,.sidebar,.right-side{display:none!important;}
`

const SO360_CSS = `
#wrapper,#container,.container,#main,.main,.search-header,.header{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;box-sizing:border-box!important;}
#main,.main{padding-left:8px!important;padding-right:8px!important;}
.res-list,.result,.results{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;box-sizing:border-box!important;}
#side,.side,.sidebar{display:none!important;}
`

const DUCKDUCKGO_CSS = `
.site-wrapper,#links,.results,ol.react-results--main{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;padding-left:8px!important;padding-right:8px!important;box-sizing:border-box!important;}
.result,.results>*{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;box-sizing:border-box!important;}
#sidebar,.sidebar,.module--sidebar{display:none!important;}
`

const DOGEDOGE_CSS = `
#wrapper,#container,.container,.results{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;box-sizing:border-box!important;}
.results{padding-left:8px!important;padding-right:8px!important;}
.results .result,.result{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;box-sizing:border-box!important;}
`

const PROFILE_CSS: Partial<Record<SearchEngineId, string>> = {
  baidu: BAIDU_CSS,
  bing: BING_CSS,
  sogou: SOGOU_CSS,
  so360: SO360_CSS,
  duckduckgo: DUCKDUCKGO_CSS,
  dogedoge: DOGEDOGE_CSS,
}

/** 按搜索引擎生成聚合列 iframe 的全宽样式，只作用于聚合搜索页内嵌结果；谷歌保持原生自适应。 */
export function buildAggregateFrameCss(profile: SearchEngineProfile): string {
  if (profile.id === 'google') return ''
  return COMMON_CSS + (PROFILE_CSS[profile.id] || '')
}

/** 判断链接是否位于谷歌结果列表内（排除搜索框、分页与导航区域）。 */
export function isGoogleResultLink(anchor: Element | null): boolean {
  if (!anchor || anchor.tagName !== 'A' || !anchor.getAttribute('href')) return false
  if (!anchor.closest('#rso, #search')) return false
  if (anchor.closest('form, [role="navigation"], #searchform, #botstuff, #hdtb, #top_nav')) return false
  return true
}

/** 聚合列内的谷歌结果链接改为新窗口打开，避免点击后当前列被结果页替换。 */
export function bindAggregateFrameLinks(profile: SearchEngineProfile, doc: Document = document, win: Window = window): void {
  if (profile.id !== 'google') return
  doc.addEventListener(
    'click',
    (event) => {
      const mouse = event as MouseEvent
      if (mouse.defaultPrevented || (typeof mouse.button === 'number' && mouse.button !== 0)) return
      if (mouse.metaKey || mouse.ctrlKey || mouse.shiftKey || mouse.altKey) return
      const target = mouse.target as Element | null
      const anchor = target && typeof target.closest === 'function' ? target.closest('a[href]') : null
      if (!anchor || !isGoogleResultLink(anchor)) return
      const href = safeHttpUrl((anchor as HTMLAnchorElement).href || anchor.getAttribute('href'))
      if (!href) return
      mouse.preventDefault()
      mouse.stopPropagation()
      mouse.stopImmediatePropagation?.()
      win.open(href, '_blank', 'noopener,noreferrer')
    },
    true,
  )
}
