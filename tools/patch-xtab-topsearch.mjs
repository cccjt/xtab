import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'

/** 保留热搜布局，通过受控服务获取榜单并展示加载、失败状态。 */
export async function patchXtabTopsearch(target = referencePath('public/xtab')) {
  const card = path.join(target, 'chunks/icon-Bd_tbDna.js')
  let source = await fs.readFile(card, 'utf8')
  source = source
    .replace('w.value.topSearch[0].id', 'w.value.topSearch?.[0]?.id')
    .replaceAll('.topSearch', '.hotSearch')
    .replace('async function A(t){', 'async function A(t,event){')
    .replace(
      'document.querySelector(".topsearch-icon-content").scrollTop=0',
      'event?.currentTarget?.closest(".topsearch-icon")?.querySelector(".topsearch-icon-content")?.scrollTo(0,0)',
    )
    .replaceAll('e=>A(t)', 'e=>A(t,e)')
    .replace('if(z.hostList=o,i.isExp)', 'if(e===z.activeId&&(z.hostList=o),i.isExp)')
    .replace('e===z.hotType[0].id', 'e===z.hotType[0]?.id')
    .replace('}z.hostList=o}', '}e===z.activeId&&(z.hostList=o)}')
  // 不再消费旧示例榜单或跨版本缓存；请求去重由自有适配器统一处理。
  source = source
    .replace('hostList:_.get("hotSearch")||[]', 'hostList:[],message:"正在加载热搜…"')
    .replace(
      /async function E\(e=z.activeId\)\{[\s\S]*?\}return a\(/,
      `async function E(e=z.activeId){
   z.message="正在加载热搜…";z.hostList=[];
   try{const {getTopListApi}=await import("./topsearch-CEMrjqzQ.js"),result=await getTopListApi({id:e,size:20});
    if(e===z.activeId){z.hostList=result.data||[];z.message=result.message||"暂无榜单数据";}
   }catch{if(e===z.activeId){z.hostList=[];z.message="热搜请求失败，请稍后重试";}}
  }return a(`,
    )
    .replace(
      /class:"topsearch-icon-content overflow-y-auto d-scrollbar-hide",(?:"data-message":h\(z\).message,)?/,
      'class:"topsearch-icon-content overflow-y-auto d-scrollbar-hide","data-message":h(z).message,',
    )
  await fs.writeFile(card, source)
  const detail = path.join(target, 'chunks/index-BAzQNMi2.js')
  source = await fs.readFile(detail, 'utf8')
  source = source.replaceAll('.topSearch', '.hotSearch')
  // 已保存的旧订阅仍使用原名称；未知标志使用本地资源，避免破图。
  source = source
    .replace('id:a.id,name:a.name}]', 'id:a.id,name:a.name,icon:i?.icon||"/xtab/offline/82740fa8e938036e.svg"}]')
    .replaceAll(' 暂无数据 ', ' 热搜服务暂未接入 ')
  // 列表和卡片均展示后端状态，刷新失败必须清空旧数据，不能继续伪装实时榜单。
  source = source
    .replace(
      /async function Te\(e,t=!1\)\{[\s\S]*?\}async function \$e/,
      `async function Te(e,t=!1){
  if(!e||Q.has(e)||(!t&&y.listMap[e]?.length))return;
  Q.add(e);y.loadingMap[e]=!0;
  try{const result=await L({id:e,size:50,refresh:t});y.listMap[e]=result.data||[];y.messageMap[e]=result.message||"暂无榜单数据";}
  catch{y.listMap[e]=[];y.messageMap[e]="热搜请求失败，请稍后重试";}
  finally{y.loadingMap[e]=!1;Q.delete(e);}
 }async function $e`,
    )
    .replace('listMap:{},loadingMap:{}', 'listMap:{},messageMap:{},serviceMessage:"正在加载热搜…",loadingMap:{}')
    .replaceAll(
      'listMap:{type:Object,default:()=>({})},loadingMap:',
      'listMap:{type:Object,default:()=>({})},messageMap:{type:Object,default:()=>({})},loadingMap:',
    )
    .replaceAll('"list-map":y.listMap,"loading-map":', '"list-map":y.listMap,"message-map":y.messageMap,"loading-map":')
    .replaceAll('"list-map","loading-map"', '"list-map","message-map","loading-map"')
    .replace('p("li",ie," 热搜服务暂未接入 ")', 'p("li",ie,h(t.messageMap[l.id]||"暂无榜单数据"),1)')
    .replace('p("li",je," 热搜服务暂未接入 ")', 'p("li",je,h(e.messageMap[e.activeBoard.id]||"暂无榜单数据"),1)')
    .replace(
      /\(async\(\)=>\{const e=await ze\(\),t=await e.getItem\("searchTopCategory"\);[\s\S]*?\}\)\(\),\(e,t\)=>/,
      `(async()=>{try{const result=await D();y.hotType=result.data||[];y.serviceMessage=result.status==="ok"?"数据来自平台公开热榜 · 缓存 5 分钟":(result.message||"热搜暂不可用");Be();}catch{y.serviceMessage="热搜请求失败，请稍后重试";Be();}finally{y.loading=!1;}})(),(e,t)=>`,
    )
    .replace('数据来自平台公开热榜 · 每 5 分钟更新', '数据来自平台公开热榜 · 缓存 5 分钟')
    .replace(
      /t\[10\]\|\|\(t\[10\]=f\("footer",\{class:"--d-label-2 h-\[20px\][\s\S]*?,-1\)\)/,
      'f("footer",{class:"--d-label-2 h-[20px] shrink-0 text-center text-[11px] leading-[20px]",title:"平台公开热榜经自有服务转接并短时缓存；受限平台显示不可用，链接打开原始平台。"},h(y.serviceMessage),1)',
    )
  await fs.writeFile(detail, source)
  // 标题悬停不再折叠热度栏，保持列表与多栏视图的数字位置稳定。
  const styles = path.join(target, 'assets/index-CpuhuQ1K.css')
  const css = await fs.readFile(styles, 'utf8')
  await fs.writeFile(styles, css.replace(/\.ts-item \.ts-item-title:hover\+em\[data-v-[\w]+\]\{[^}]*\}/g, ''))
}
