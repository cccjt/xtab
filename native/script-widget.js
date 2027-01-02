// 正式桌面与商城共用当前 Vue，避免混用旧归档运行时导致生命周期失效。
import {h,ref,watch,inject,onMounted,onBeforeUnmount as unmounted,nextTick} from 'vue';
import {jsonValue,scriptMessage,scriptPageCapable,scriptSource,scriptMetadata,websiteUrl} from './script-model.js';
import {aggregateSearchUrl} from './aggregate-search.js';
import {pageUrl} from './script-share.js';
import {createScriptHost} from './script-host.js';
import {BUILTINS,LEGACY_BUILTINS} from './builtin-scripts.js';
import {registerDesktopCard} from './script-desktop-debug.js';
import WidgetMoveHandle from './widget-move-handle.js';
import {resolvePluginSource,readPluginFile,retainPluginPackage,packageKeyOf} from './plugin-package-store.js';
import {notesClipPath} from './notes-surfaces.js';
import {registerCardMenu,updateCardMenu,unregisterCardMenu,clearCardMenu} from './script-card-menu.js';
import {createScriptMedia} from './script-media.js';
import {createBackgroundBridge} from './script-background-client.js';
import {createPageChannel} from './script-page-channel.js';
import {snapshotSignature,clearCardSnapshots} from './card-snapshot.js';
import {cardActivationQueue} from './card-activation.js';
import {createCardLifecycle,cardWakeScheduler} from './card-lifecycle.js';
import {validateStaticTabs} from './static-card-tabs.js';
import {staticCardCache,validateStaticAction,renderStaticCard,snapshotStaticCard} from './static-card.js';

// 网页版没有扩展注入能力，带匹配规则的组件只显示说明，不启动沙箱。
// 沙箱入口附带构建版本号，部署后浏览器会请求新的 HTML 与脚本，避免沿用旧缓存。
const SANDBOX_PAGE_URL='/sandbox/widget.html'+(typeof __XTAB_BUILD__==='string'?'?v='+encodeURIComponent(__XTAB_BUILD__):'');
const IS_EXTENSION=!!globalThis.chrome?.runtime?.id;
/** 网站只能展示使用指引，不能代替用户授权扩展。 */
function openExtension(){window.dispatchEvent(new window.CustomEvent('xtab:script-permission-help'));}
/** 内置天气插件自带详情标题与关闭按钮；旧版源码未传 header:false 时也隐藏宿主白底标题栏。 */
function weatherOwnHeader(source){
 const text=typeof source==='string'?source:'';
 return /^\/\/[ \t]*@name[ \t]+天气[ \t]*(?:\r?\n|$)/m.test(text)&&(/^\/\/[ \t]*@author[ \t]+云创未来[ \t]*(?:\r?\n|$)/m.test(text)||text.includes('原版天气卡片与详情'))&&text.includes('wx-detail')&&text.includes('weather-icon');
}
// 官方天气详情自绘深色外框；静态入口沿用组件声明的尺寸与底色，避免默认高度留白和白色加载层，并支持点击遮罩关闭。
const WEATHER_PLUGIN_ID='p-7b98e5524bd64d52bbcb80bb',WEATHER_DETAIL_DEFAULTS={width:920,height:600,radius:22,background:'#101623',color:'#e9edf5',closeOnBackdrop:true};
/** 读取脚本头部版本号，用于避免旧插件包回源覆盖已升级的本地源码。 */
function scriptVersion(source){try{return scriptMetadata(source).version||''}catch{return ''}}
/** 仅当回源源码版本严格低于当前源码时返回 true；缺少版本信息时保持旧口径允许回源。 */
function olderScriptVersion(candidate,current){
 const parse=value=>{const match=/^(\d+)\.(\d+)\.(\d+)$/.exec(value||'');return match?[Number(match[1]),Number(match[2]),Number(match[3])]:null;};
 const left=parse(candidate),right=parse(current);
 if(!left||!right)return false;
 for(let i=0;i<3;i++){if(left[i]!==right[i])return left[i]<right[i];}
 return false;
}
/** 旧天气详情带底部来源栏、可滚动根或旧折线高度；即使版本号被写新也不能回源覆盖。 */
function oldWeatherDetail(source){
 const text=typeof source==='string'?source:'';
 return text.includes('wx-source')||text.includes('#root{overflow:auto')||text.includes("height:'92px'")||text.includes("height:'150px'");
}
/** 旧插件包缺少新版天气源码自带的全屏按钮时也不能覆盖本地已升级源码。 */
function retiresWeatherSource(candidate,current){
 if(olderScriptVersion(scriptVersion(candidate),scriptVersion(current)))return true;
 if(!weatherOwnHeader(current))return false;
 return oldWeatherDetail(candidate)||(current.includes('wx-fullscreen')&&!candidate.includes('wx-fullscreen'));
}

/** 卡片常驻原 iframe；详情使用独立 dialog 与独立沙箱实例，打开期间暂停卡片宿主，关闭后恢复。 */
export default {props:{data:Object,visible:{type:Boolean,default:true},preview:Boolean,debug:Boolean,source:{type:String,default:''},onDebug:Function},setup(props,context){
 const expose=context?.expose;
 const theme=inject('xtab-widget-theme',null),detail=ref({}),surfaces=ref([]),surfaceActive=ref(false),clip=ref(''),frameLayout=ref(null);
 // 移动端模拟下沙箱 iframe 的内部视口会小于元素尺寸，按实测比例放大 iframe 画布后内容才能 1:1 落在卡片/详情上。
 const frameRatio=ref(1),detailFrameRatio=ref(1);
 // 手机模拟下沙箱 iframe 视口被压缩且整屏画布只绘制左上角；检测到缩放后卡片改用局部坐标系。
 // 手机网页版直接使用卡片局部坐标系：整屏画布在部分内置浏览器里会被裁切或错位。
 const compactLayout=ref(false),detectedCompact=ref(false);
 const narrowHost=()=>!IS_EXTENSION&&typeof window!=='undefined'&&window.innerWidth<=480;
 function refreshCompact(){compactLayout.value=detectedCompact.value||narrowHost();}
 refreshCompact();
 let bootSeen=false,detailBootSeen=false;
 // 分组常驻后整块面板会被整屏平移：把卡片坐标换算成「本组在前台时」的位置，
 // iframe 偏移与沙箱根节点用同一个值，滑动过程中内容自然跟随卡片，无需逐帧纠正。
 function panelShift(element){
  const panel=element?.closest?.('.app-icon-item'),transform=panel?globalThis.getComputedStyle?.(panel)?.transform:'';
  const match=typeof transform==='string'?/^(matrix|matrix3d)\(([^)]+)\)/.exec(transform):null;
  if(!match)return{x:0,y:0};
  const parts=match[2].split(',').map(Number),index=match[1]==='matrix3d'?[12,13]:[4,5];
  return{x:Number.isFinite(parts[index[0]])?parts[index[0]]:0,y:Number.isFinite(parts[index[1]])?parts[index[1]]:0};
 }
 // 仅公开卡片矩形和视口大小；桌面卡片共用稳定视口，预览保持容器原尺寸。
 const widgetGrid=inject('xtab-widget-grid',null);
 /** 尺寸协议为「行x列」，兼容旧值 mini/small/medium。 */
 function layoutSpan(value){const text=({mini:'1x1',small:'2x2',medium:'2x4'})[value]||value||'2x2',match=/^([1-9]\d{0,2})x([1-9]\d{0,2})$/i.exec(text);return match?{rows:Number(match[1]),cols:Number(match[2])}:{rows:2,cols:2};}
 const layout=()=>{const span=layoutSpan(props.data.size),grid=props.preview?null:widgetGrid?.value,value={size:span.rows+'x'+span.cols,theme:theme?.value==='dark'?'dark':'light',rows:span.rows,columns:span.cols,renderedRows:span.rows,renderedColumns:span.cols,width:0,height:0,cell:0,gap:0,rowGap:0,compressed:false},rect=anchor.value?.getBoundingClientRect?.();if(rect){// 列表预览容器由宿主用 transform 等比缩放，getBoundingClientRect 会返回缩放后的尺寸；预览必须使用未缩放的布局像素，否则组件按缩小后的 cardBounds 只绘制左上角区域。
 const preview=!!props.preview;const naturalWidth=preview?(anchor.value?.clientWidth||rect.width):rect.width,naturalHeight=preview?(anchor.value?.clientHeight||rect.height):rect.height;value.width=naturalWidth;value.height=naturalHeight;value.renderedColumns=Math.max(1,Math.min(span.cols,Number.isFinite(grid?.columns)?Math.floor(grid.columns):span.cols));value.compressed=value.renderedColumns<span.cols;value.cell=Number.isFinite(grid?.cell)&&grid.cell>0?grid.cell:value.width/value.renderedColumns;value.gap=Number.isFinite(grid?.gap)&&grid.gap>=0?grid.gap:0;value.rowGap=Number.isFinite(grid?.rowGap)&&grid.rowGap>=0?grid.rowGap:0;if(compactLayout.value){value.cardBounds={x:0,y:0,width:naturalWidth,height:naturalHeight};value.viewport={width:naturalWidth,height:naturalHeight};}else{const shift=panelShift(anchor.value);value.cardBounds={x:rect.left-shift.x,y:rect.top-shift.y,width:naturalWidth,height:naturalHeight};value.viewport=preview?{width:naturalWidth,height:naturalHeight}:{width:window.innerWidth,height:window.innerHeight};}const now=Date.now();if(now-radiusAt>500){radiusAt=now;const radius=parseFloat(globalThis.getComputedStyle?.(anchor.value)?.borderRadius);radiusCache=Number.isFinite(radius)?radius:NaN;}if(Number.isFinite(radiusCache))value.cardRadius=radiusCache;}if(!props.preview&&rect)value.stableViewport=true;if(canFloat())value.floating=true;return value;};
 // 详情仅接受有限的尺寸、样式和交互选项，脚本不能注入任意宿主机样式或脚本。
 const DETAIL_COLOR=/^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(?:rgb|rgba|hsl|hsla)\(\s*[0-9.%\s,/]+\)|[a-zA-Z]{3,20})$/;
 function detailColor(value,label){
  const text=typeof value==='string'?value.trim():'';
  if(!text||text.length>60||!DETAIL_COLOR.test(text))throw Error(label+' 颜色格式无效');
  return text;
 }
 function setDetailOptions(value={},merge=false){
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('详情选项必须为对象');
  const next=merge?{...detail.value}:{};
  const ranges={width:[240,1920],height:[160,1440],radius:[0,40],padding:[0,120],minWidth:[120,1920],minHeight:[80,1440],maxWidth:[240,3840],maxHeight:[120,3840],offset:[0,2000]};
  const booleans=['header','frame','fullscreen','resizable','closeOnBackdrop','closeOnEsc','showClose','showOpenPage','showFullscreen','mask','maskBlur','draggable','border','shadow','animation','lockScroll','restoreFocus'];
  // 先校验全部字段再赋值，避免错误参数留下半更新状态。
  for(const [key,item]of Object.entries(value)){
   if(['width','height'].includes(key)&&typeof item==='string'){
    if(!/^\d+(?:\.\d+)?%$/.test(item)||!(parseFloat(item)>0&&parseFloat(item)<=100))throw Error(key+' 百分比必须大于 0 且不超过 100%');
    next[key]=parseFloat(item)+'%';
   }else if(Object.hasOwn(ranges,key)){if(typeof item!=='number'||!Number.isFinite(item))throw Error(key+' 必须为有限数字');const [min,max]=ranges[key];next[key]=Math.max(min,Math.min(max,item));}
   else if(booleans.includes(key)){if(typeof item!=='boolean')throw Error(key+' 必须为布尔值');next[key]=item;}
   else if(['background','color','maskColor'].includes(key)){next[key]=detailColor(item,key);}
   else if(key==='align'){if(!['center','top','bottom'].includes(item))throw Error('align 只支持 center、top 或 bottom');next.align=item;}
   else if(key==='title'){if(typeof item!=='string')throw Error('title 必须为字符串');const text=item.trim();if(text.length>80||/[\u0000-\u001f\u007f]/.test(text))throw Error('title 最多 80 个字符且不能包含控制字符');next.title=text;}
   else if(key==='dragRegion'){
    next.dragRegion=item===null?null:normalizeDragRect(item);
   }
   else if(key==='dragRegions'){
    if(!Array.isArray(item)||item.length>8)throw Error('dragRegions 必须是至多 8 个矩形的数组');
    next.dragRegions=item.map(normalizeDragRect);
   }
   else throw Error('不支持的详情选项：'+key);
  }
  if(Number.isFinite(next.minWidth)&&Number.isFinite(next.maxWidth)&&next.minWidth>next.maxWidth)throw Error('minWidth 不能大于 maxWidth');
  if(Number.isFinite(next.minHeight)&&Number.isFinite(next.maxHeight)&&next.minHeight>next.maxHeight)throw Error('minHeight 不能大于 maxHeight');
  detail.value=next;
  if(value.resizable===false||value.fullscreen===true)endDetailResize();
  // draggable 默认开启，仅显式传 false 时禁用拖动。
  const dragEnabled=next.draggable!==false&&next.fullscreen!==true&&next.align===undefined&&next.offset===undefined&&(next.header===true||hasDragRegion(next));
  if(!dragEnabled)resetDetailDrag();
  if(value.lockScroll!==undefined)updateScrollLock();
  // 尺寸更新完成布局后重新收回旧拖动偏移，不改变脚本请求的尺寸和对齐选项。
  scheduleDetailClamp();
 }
 /** 自绘标题栏组件可声明多块相对详情左上角的透明拖拽区，覆盖顶栏空白而不遮挡交互控件。 */
 function normalizeDragRect(value){
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('拖拽区域无效');
  const r={};
  for(const field of ['x','y','width','height']){
   const v=value[field];if(typeof v!=='number'||!Number.isFinite(v))throw Error('拖拽区域 '+field+' 必须为有限数字');
   r[field]=Math.max(0,Math.min(4000,v));
  }
  if(r.width<=0||r.height<=0)throw Error('拖拽区域宽高必须大于 0');
  return r;
 }
 function validDragRect(r){return !!r&&typeof r==='object'&&['x','y','width','height'].every(k=>typeof r[k]==='number'&&Number.isFinite(r[k]))&&r.width>0&&r.height>0;}
 function hasDragRegion(o){
  if(!o)return false;
  if(validDragRect(o.dragRegion))return true;
  return Array.isArray(o.dragRegions)&&o.dragRegions.some(validDragRect);
 }
 function detailDragRegionStyles(){
  const o=detail.value||{};
  const list=Array.isArray(o.dragRegions)&&o.dragRegions.length?o.dragRegions.filter(validDragRect):(validDragRect(o.dragRegion)?[o.dragRegion]:[]);
  return list.map(r=>({left:r.x+'px',top:r.y+'px',width:r.width+'px',height:r.height+'px'}));
 }
 // 百分比明确相对页面视口，避免嵌套容器改变参照；CSS 再施加最小尺寸与安全边距。
 const detailLength=(value,unit)=>typeof value==='string'?parseFloat(value)+unit:typeof value==='number'?value+'px':undefined;
 const anchor=ref(),hovered=ref(false),frame=ref(),dialog=ref(),surface=ref(),revision=ref(0),error=ref(''),view=ref('card'),fullscreen=ref(false),metadata=ref({name:'脚本组件'}),running=ref(props.data.config.scriptEnabled!==false),webLocked=ref(false),ownDetailHeader=ref(false);
 // 桌面右上侧提醒浮层：确认状态按组件实例持久化到本机，避免同一提醒重复弹出。
 const notifications=ref([]);
 const notifyAckKey=()=>'xtab:notify-ack:'+String(props.data.scriptStorageId||props.data.id||'widget');
 function readNotifyAcks(){try{const list=JSON.parse(localStorage.getItem(notifyAckKey())||'[]');return Array.isArray(list)?list.filter(item=>typeof item==='string'):[];}catch{return [];}}
 function showNotify(params){
  if(props.preview)return {shown:false,reason:'预览不支持桌面提醒'};
  const title=String(params?.title||'').trim().slice(0,120),body=String(params?.body||'').trim().slice(0,600);
  const id=String(params?.id||'').trim().slice(0,160)||(title+'|'+body);
  if(!title)throw Error('提醒标题不能为空');
  if(readNotifyAcks().includes(id))return {shown:false,acknowledged:true};
  if(notifications.value.some(item=>item.id===id))return {shown:false,duplicate:true};
  const entry={id,title,body,ackText:String(params?.ackText||'我已知道了').trim().slice(0,24)||'我已知道了'};
  notifications.value=[...notifications.value.slice(-3),entry];
  return {shown:true};
 }
 function acknowledgeNotify(id){
  try{const list=readNotifyAcks();if(!list.includes(id)){list.push(id);localStorage.setItem(notifyAckKey(),JSON.stringify(list.slice(-500)));}}catch{}
  notifications.value=notifications.value.filter(item=>item.id!==id);
 }
 // 组件源码尚未加载时也能从官方标识识别天气详情，沿用其尺寸与底色。
 const isWeatherDetail=()=>ownDetailHeader.value||props.data.config?.pluginId===WEATHER_PLUGIN_ID||weatherOwnHeader(props.source);
 const normalizeDetailOptions=options=>isWeatherDetail()&&options&&typeof options==='object'&&!Array.isArray(options)?{...WEATHER_DETAIL_DEFAULTS,...options,header:false}:options;
 // 详情是独立沙箱实例：卡片 iframe 从不切换视图，关闭详情只销毁弹窗实例，卡片不会重载或闪白。
 const detailDialog=ref(),detailFrame=ref(),detailRevision=ref(0),detailActive=ref(false),detailError=ref(''),detailLoading=ref(false),detailReady=ref(false),cardReady=ref(false);
 // 首次缺包单独展示下载状态；脚本业务错误不进入自动重试循环。
 const packageLoading=ref(false),packageFailed=ref(false);
 // 图片封面与运行沙箱分开持有；账号/源码/配置/主题共同决定显示身份。
 const snapshotOwner=inject('xtab-media-owner',null),staticRecord=ref(null),cardMounted=ref(false),detailMounted=ref(false);
 const owner=()=>snapshotOwner?.value||'guest',snapshotTheme=()=>theme?.value==='dark'?'dark':'light';
 let refreshTimer,intersectionObserver,intersecting=true,staticPointer,staticGeneration=0,detailInitializing='';
 const cardPainted=ref(false);
 let provisionalStatic=false,coverTimer,coverAbort,declaredStatic=false,pendingStaticDescriptor=null;
 let staticKey='',staticRevision,configIdentity='',configSerial=0,staticTimer,refreshFinish,bootFinish,detailBootFinish,detailAbort,releaseDetailPackage,capturePending,staticElement,staticCleanup,staticRendered,staticInteractive=false,life;
 const cache=staticCardCache(),wakeKey=String(props.data.id)+':'+crypto.randomUUID();
 function clearStatic(){staticCleanup?.();staticCleanup=null;staticRendered=null;staticRecord.value=null;provisionalStatic=false;cardWakeScheduler.remove(wakeKey);}
 const staticIdentity=()=>[owner(),props.data.id,snapshotSignature(props.data),snapshotTheme(),configIdentity,packageKeyOf(props.data.config)];
 function renewStaticKey(){cache.release(staticKey,staticRevision);staticKey=JSON.stringify(staticIdentity());staticRevision=cache.begin(staticKey);}
 // 首屏同步命中最近显示，不等待配置 RPC、下载或启动队列；旧动作须等配置确认。
 function primeStatic(){if(props.preview||props.debug||debugSink||overrideSource||props.data.config.scriptEnabled===false||webLocked.value)return;const latest=cache.findLatest(staticIdentity());if(latest){staticRecord.value=latest.record;provisionalStatic=true;}}
 // 配置确认只决定动作与更新；已有同身份图片继续作封面，避免精确缓存未命中时闪空白。
 function loadStatic(){renewStaticKey();const cached=!props.preview&&!props.debug&&!debugSink&&!overrideSource?cache.read(staticKey):null;provisionalStatic=false;if(cached){presentStatic(cached);validateStaticLayout();if(staticRecord.value.mode==='cover')void wakeCard('startup');else{running.value=false;scheduleStaticWake();}}else{if(staticRecord.value)presentStatic({...staticRecord.value,mode:'cover',action:undefined,nextRefreshAt:null});else clearStatic();void wakeCard('startup');}}
 // 查询结果展示相同时保留原节点，只更新动作和下次查询时间。
 function presentStatic(record){const previous=staticRecord.value;if(previous&&JSON.stringify(previous.card)===JSON.stringify(record.card)&&JSON.stringify(previous.tabs)===JSON.stringify(record.tabs)){Object.assign(previous,{action:record.action,mode:record.mode,refreshOnDetailClose:record.refreshOnDetailClose,nextRefreshAt:record.nextRefreshAt});void nextTick().then(()=>{if(staticElement)bindStatic(staticElement);});return;}staticRecord.value=record;void nextTick().then(()=>{if(staticElement)bindStatic(staticElement);});}
 // 网格尺寸变化先缩放旧画面，缓存只作为封面；新沙箱画好前不露出加载占位。
 function scaleStatic(){if(staticInteractive)return;const rect=anchor.value?.getBoundingClientRect?.(),card=staticRecord.value?.card,node=staticElement?.shadowRoot?.firstElementChild;if(!rect||!card||!node||!rect.width||!rect.height)return;node.style.width=card.width+'px';node.style.height=card.height+'px';node.style.transformOrigin='0 0';node.style.transform=`scale(${rect.width/card.width},${rect.height/card.height})`;}
 function validateStaticLayout(){const rect=anchor.value?.getBoundingClientRect?.(),record=staticRecord.value;if(!record||!rect||!rect.width||!rect.height)return;scaleStatic();if(Math.abs(rect.width-record.card.width)<=1&&Math.abs(rect.height-record.card.height)<=1)return;if(record.mode!=='cover'){presentStatic({...record,mode:'cover'});cardWakeScheduler.remove(wakeKey);}if(!provisionalStatic&&!cardMounted.value)void wakeCard('startup');}
 function bindStatic(element){
  if(!element){staticCleanup?.();staticCleanup=null;staticRendered=null;staticElement=null;staticInteractive=false;return;}
  staticElement=element;const record=staticRecord.value,interactive=!!record?.tabs&&!provisionalStatic&&record.mode!=='cover';
  // 配置确认前同样展示榜单缓存，但 inert 禁止链接与控制交互，确认后不重建画面。
  element.inert=!!record?.tabs&&!interactive;
  if(record&&staticRendered!==record){
   staticCleanup?.();staticInteractive=!!record.tabs;
   staticCleanup=renderStaticCard(element.shadowRoot||element.attachShadow({mode:'open'}),record.card,{tabs:record.tabs,onOpen:url=>{if(!props.preview&&!provisionalStatic&&staticRecord.value?.mode!=='cover')window.open(websiteUrl(url),'_blank','noopener,noreferrer');},onDetail:()=>staticAction({type:'click',stopPropagation(){}})});staticRendered=record;
  }scaleStatic();
 }

 function staticAction(event){event.stopPropagation();if(provisionalStatic||staticRecord.value?.mode==='cover')return;if(event.type==='click'&&staticPointer&&Math.hypot(event.clientX-staticPointer.x,event.clientY-staticPointer.y)>6)return;if(event.type==='keydown'&&!['Enter',' '].includes(event.key))return;if(event.type==='keydown')event.preventDefault();if(String(globalThis.getSelection?.()||'').trim())return;const action=staticRecord.value?.action||{type:'detail',options:{header:true}};if(action.type==='url'){if(!props.preview)window.open(websiteUrl(action.url),'_blank','noopener,noreferrer');return;}if(action.type==='page'){openPage(action.route);return;}void changeView('detail',{options:action.options||{}}).catch(reason=>{detailError.value=String(reason?.message||reason);});}
 // 配置快照只用于显示失效判断，既不保存响应副本也不回写业务配置。
 function refreshConfig(initial=false){const serial=++configSerial;const apply=value=>{if(serial!==configSerial||destroying)return;const identity=snapshotSignature({config:value});if(initial){configIdentity=identity;loadStatic();}else if(identity!==configIdentity){configIdentity=identity;invalidateStatic();}};if(!props.preview&&typeof window.__XTAB_SERVICE==='function'){Promise.resolve(window.__XTAB_SERVICE('scriptStorage',{component:props.data.scriptStorageId||props.data.id,kind:'config',action:'poll'})).then(apply,()=>{if(initial&&serial===configSerial){configIdentity='unavailable:'+crypto.randomUUID();loadStatic();}});}else apply({});}
 function invalidateStatic(){declaredStatic=false;pendingStaticDescriptor=null;staticGeneration++;clearTimeout(staticTimer);cancelCover();life?.invalidate();cache.invalidate(staticKey);clearStatic();renewStaticKey();if(!cardMounted.value&&!detailActive.value)void wakeCard('refresh');else if(cardReady.value)scheduleCover();}
 function scheduleStaticWake(){cardWakeScheduler.remove(wakeKey);const at=staticRecord.value?.nextRefreshAt;if(!Number.isFinite(at))return;cardWakeScheduler.set(wakeKey,at,async()=>{if(props.visible===false||!intersecting||detailActive.value){cardWakeScheduler.set(wakeKey,Date.now()+60000,()=>{scheduleStaticWake();});return;}await new Promise(resolve=>{refreshFinish=resolve;refreshTimer=setTimeout(()=>{const schedule=host?.getWakeSchedule?.();if(staticRecord.value){const at=schedule?.nextRunAt;staticRecord.value.nextRefreshAt=Number.isFinite(at)&&at>Date.now()?at:Date.now()+3600000;if(host?.canSleep())void sleepCard();scheduleStaticWake();}finishRefresh();},20000);void wakeCard('refresh').catch(()=>finishRefresh());});});}
 function finishRefresh(){clearTimeout(refreshTimer);refreshFinish?.();refreshFinish=null;}
 // 首次配置可能晚于可见性启动返回；已有实例继续采集，不能重置首帧并等待不会再次发送的 ready。
 function wakeCard(reason){if(cardMounted.value||destroying||props.data.config.scriptEnabled===false||webLocked.value||detailActive.value||props.visible===false||!props.preview&&(globalThis.document?.hidden||!intersecting))return Promise.resolve();return life.wake(reason).catch(reason=>{if(reason?.name!=='AbortError'&&!destroying)error.value=String(reason?.message||reason);finishRefresh();});}
 // 宿主声明校验与休眠分离，先给 SDK 回执，再在空闲后尝试卸载。
 function declareStatic(value){
  if(!value||!['entry','ready'].includes(value.mode))throw Error('静态声明无效');
  const tabs=value.tabs===undefined?undefined:validateStaticTabs(value.tabs);if(tabs&&value.mode!=='ready')throw Error('榜单缓存仅支持 ready 声明');
  const action=validateStaticAction(value.action);if(action.type==='detail'){const previous=detail.value;try{setDetailOptions(action.options||{});}finally{detail.value=previous;}}
  if(value.mode==='entry'&&(typeof value.title!=='string'||!value.title.trim()||value.title.length>120))throw Error('入口标题无效');
  if(value.icon!==undefined&&(typeof value.icon!=='string'||value.icon.length>64000||!/^data:image\/(?:png|jpeg|webp|gif);base64,[a-zA-Z0-9+/=]+$/.test(value.icon)))throw Error('入口图标必须是内嵌位图');
  if(value.nextRefreshAt!==undefined&&(!Number.isFinite(value.nextRefreshAt)||value.nextRefreshAt<=Date.now()))throw Error('更新时间必须是未来的时间戳');
  if(props.preview||props.debug||debugSink||overrideSource)return;
  declaredStatic=true;cancelCover();
  // 展示声明也受最短周期约束，不能借反复唤醒绕过 poll 下限。
  const nextRefreshAt=value.nextRefreshAt===undefined?undefined:Math.max(value.nextRefreshAt,Date.now()+3600000);
  if(nextRefreshAt!==value.nextRefreshAt)console.warn('GM_staticCard.nextRefreshAt 已提高至 1 小时后，请修改组件源码');
  const descriptor={mode:value.mode,title:value.title,icon:value.icon,action,nextRefreshAt,tabs},current=run,generation=staticGeneration;pendingStaticDescriptor=descriptor;
  clearTimeout(staticTimer);let attempts=0;
  const attempt=async()=>{if(current!==run||generation!==staticGeneration||destroying||!cardMounted.value)return;if(detailActive.value||!cardReady.value||!host?.canSleep()){if(++attempts<30)staticTimer=setTimeout(attempt,500);else{declaredStatic=false;scheduleCover();}return;}const ok=await life.requestStatic(descriptor);if(!ok&&current===run&&generation===staticGeneration&&++attempts<30)staticTimer=setTimeout(attempt,500);else if(!ok&&current===run&&generation===staticGeneration){declaredStatic=false;scheduleCover();}else finishRefresh();};
  staticTimer=setTimeout(attempt,0);
 }
 // 卡片默认只作静态入口；首屏完成并通过保存屏障后卸载，点击在独立详情中交互。
 // 采集只绑定实际内容代次，无关配置广播/相同配置回读不能取消缓存。
 function cancelCover(){clearTimeout(coverTimer);coverAbort?.abort();coverAbort=null;}
 // 无法安全复制的画面只显示通用入口；输入与私密正文不进入显示缓存。
 function automaticEntry(){const current=layout();return{width:current.width||300,height:current.height||140,theme:snapshotTheme(),tree:{tag:'div',style:{display:'flex','align-items':'center','justify-content':'center',width:'100%',height:'100%','background-color':snapshotTheme()==='dark'?'#182333':'#f6f9fd',color:snapshotTheme()==='dark'?'#c6d4e8':'#50617a'},children:[props.data.name||metadata.value.name||'组件']}};}
 // 自动卡片跨日校准一次显示，业务轮询仍以宿主记录的更早截止时间为准。
 async function freezeAutomatic(value){const card=snapshotStaticCard(value);if(!card||detailActive.value)return;const midnight=new Date();midnight.setHours(24,0,0,0);const descriptor=pendingStaticDescriptor,deadlines=[host?.getWakeSchedule?.()?.nextRunAt,descriptor?.nextRefreshAt,...(descriptor?.mode==='entry'?[]:[Math.max(midnight.getTime(),Date.now()+3600000)])].filter(Number.isFinite),record={card,...(descriptor?.tabs?{tabs:descriptor.tabs}:{}),action:descriptor?.action||{type:'detail',options:{header:true}},refreshOnDetailClose:descriptor?.mode!=='entry',nextRefreshAt:deadlines.length?Math.min(...deadlines):null};cache.write(staticKey,record,staticRevision);presentStatic(record);scheduleStaticWake();await sleepCard();}
 function scheduleCover(){
  if(props.preview||props.debug||debugSink||overrideSource||declaredStatic)return;
  cancelCover();const current=run,generation=staticGeneration;let attempts=0;
  const valid=()=>current===run&&generation===staticGeneration&&!destroying&&!declaredStatic&&cardMounted.value;
  const attempt=async()=>{
   if(!valid())return;
   if(detailActive.value)return;
   if(!cardReady.value||!host?.canSleep()||error.value){coverTimer=setTimeout(attempt,++attempts<30?500:5000);return;}
   if(!cardPainted.value){if(++attempts<30){coverTimer=setTimeout(attempt,500);return;}await host.waitForIdle();if(valid()&&!detailActive.value&&host.canSleep())await freezeAutomatic(automaticEntry());return;}
   const controller=new AbortController();coverAbort=controller;
   try{await cardActivationQueue.enqueue({key:wakeKey+':cover:'+current,kind:'maintenance',priority:-10,signal:controller.signal,run:async signal=>{
    if(!valid())return;if(!host?.canSleep())throw Object.assign(Error('卡片仍在处理任务'),{retryable:true});await host.waitForIdle();
    const value=await captureCard({mode:'auto'},signal);
    if(!valid())return;if(!host?.canSleep())throw Object.assign(Error('卡片仍在处理任务'),{retryable:true});
    await freezeAutomatic(snapshotStaticCard(value)?value:automaticEntry());
   }});}catch(reason){if(valid()&&reason?.retryable&&++attempts<30){coverTimer=setTimeout(attempt,500);return;}if(valid()&&!detailActive.value&&host?.canSleep()){await host.waitForIdle();if(valid()&&!detailActive.value&&host.canSleep())await freezeAutomatic(automaticEntry());}}
  };
  coverTimer=setTimeout(attempt,300);
 }
 let packageRetryTimer,packageRetryAttempt=0,packageRetryRequested=false;
 function clearPackageRetry(){clearTimeout(packageRetryTimer);packageRetryTimer=undefined;}
 function schedulePackageRetry(){
  clearPackageRetry();
  const delay=[30000,60000,120000][packageRetryAttempt++];
  if(delay!==undefined)packageRetryTimer=setTimeout(()=>{packageRetryTimer=undefined;void retryPackage();},delay);
 }
 async function retryPackage(manual=false){
  if(!packageFailed.value||destroying||!running.value||initializing===run)return;
  clearPackageRetry();
  if(manual){packageRetryAttempt=0;packageRetryRequested=true;}
  await cardActivationQueue.enqueue({key:wakeKey+':package:'+run,run:()=>initialize()});
 }
 function packageReady(event){if(event?.detail?.id===props.data.config.pluginId)return retryPackage();}
 function packageOnline(){return retryPackage(true);}
 const detailResizing=ref(false);let detailResizeSession=null;
 const detailDragging=ref(false),detailDrag=ref({x:0,y:0});let detailDragSession=null,detailClampQueued=false;
 // 窗口边框仅保存在宿主本机，按账号和桌面实例隔离，不进入组件配置文档。
 const detailBoundsKey=()=> 'xtab:detail-bounds:v1:'+encodeURIComponent(owner())+':'+encodeURIComponent(String(props.data.id));
 // 仅在窗口实际可拖动或可缩放时记忆边框，避免给不可移动的详情写入位置。
 const remembersDetail=()=>!props.preview&&!props.debug&&!externalDetail&&!!props.data.id&&(canDragDetail()||canResizeDetail())&&!detail.value.align&&detail.value.offset===undefined;
 let normalDetailBounds=null,normalDetailBoundsKey='';
 const restoredDetailBounds=ref(false);
 function readDetailBounds(){
  if(!remembersDetail())return null;
  try{const b=JSON.parse(localStorage.getItem(detailBoundsKey()));return b&&['left','top','width','height'].every(k=>Number.isFinite(b[k]))&&b.width>0&&b.height>0?b:null;}catch{return null;}
 }
 function saveDetailBounds(){
  if(!remembersDetail()||!detailActive.value||fullscreen.value||window.innerWidth<=720)return;
  const r=detailDialog.value?.getBoundingClientRect?.();if(!r||!(r.width>0&&r.height>0))return;
  normalDetailBounds={left:r.left,top:r.top,width:r.width,height:r.height};normalDetailBoundsKey=detailBoundsKey();
  try{localStorage.setItem(detailBoundsKey(),JSON.stringify(normalDetailBounds));}catch{/* 本机存储不可用不阻止拖动与关闭。 */}
 }
 async function restoreDetailBounds(){
  if(!remembersDetail()||fullscreen.value||window.innerWidth<=720)return;
  const b=(normalDetailBoundsKey===detailBoundsKey()?normalDetailBounds:null)||readDetailBounds();if(!b)return;
  // 已记忆窗口直接恢复静态布局，避免入场 scale(.97) 扭曲边框测量。
  restoredDetailBounds.value=true;
  // 先用当前视口收紧宽高，再按渲染后的真实边框恢复坐标。
  const o=detail.value,next={...o};
  for(const [key,viewport,hard]of [['width',window.innerWidth,1920],['height',window.innerHeight,1440]]){const percent=typeof o[key]==='string',size=Math.max(1,Math.min(b[key],viewport-40,o[key==='width'?'maxWidth':'maxHeight']||(percent?Infinity:hard)));next[key]=percent?(size/viewport*100)+'%':size;}
  detail.value=next;
  detailDrag.value={x:0,y:0};await nextTick();
  const r=detailDialog.value?.getBoundingClientRect?.();if(!r||!detailActive.value||fullscreen.value)return;
  detailDrag.value={x:Math.max(8,Math.min(b.left,window.innerWidth-8-r.width))-r.left,y:Math.max(8,Math.min(b.top,window.innerHeight-8-r.height))-r.top};
  scheduleDetailClamp();
 }
 let scrollLocked=false,scrollLockPrevious='';
 // 详情打开时可锁定页面滚动；恢复时写回打开前的内联值。
 function updateScrollLock(){
  const should=detailActive.value&&detail.value.lockScroll!==false;
  const root=globalThis.document?.documentElement;
  if(!root?.style)return;
  if(should&&!scrollLocked){scrollLockPrevious=root.style.overflow||'';root.style.overflow='hidden';scrollLocked=true;}
  else if(!should&&scrollLocked){root.style.overflow=scrollLockPrevious;scrollLocked=false;}
 }
 // 所有全屏入口共用清理，手柄移除前先释放捕获。
 function setDetailFullscreen(value,boundsSaved=false){if(value){if(!boundsSaved)saveDetailBounds();endDetailResize();resetDetailDrag();}fullscreen.value=value;if(!value)void restoreDetailBounds();void nextTick().then(()=>detailMedia?.sync());}
 // 默认允许拖动位置；自绘标题栏需声明 dragRegion dragRegions 才能提供拖拽区。
 const canDragDetail=()=>detailActive.value&&detail.value.draggable!==false&&!ownDetailHeader.value&&!fullscreen.value&&window.innerWidth>720&&(detail.value.header===true||hasDragRegion(detail.value));
 function resetDetailDrag(){const session=detailDragSession;detailDragSession=null;detailDragging.value=false;detailDrag.value={x:0,y:0};if(session)try{session.target.releasePointerCapture(session.pointerId);}catch{}}
 function endDetailDrag(event){const session=detailDragSession;if(!session||event?.pointerId!==undefined&&session.pointerId!==event.pointerId)return;detailDragSession=null;detailDragging.value=false;saveDetailBounds();try{session.target.releasePointerCapture(session.pointerId);}catch{}}
 // 视口缩小或详情放大后，按新的实际边框校正已保存位移，避免右侧/底部移出屏幕。
 function scheduleDetailClamp(){
  if(detailClampQueued)return;
  detailClampQueued=true;
  void nextTick().then(()=>{detailClampQueued=false;if(!destroying)clampDetailDrag();});
 }
 function clampDetailDrag(){
  if(!detailActive.value||fullscreen.value||window.innerWidth<=720||(!detailDrag.value.x&&!detailDrag.value.y))return;
  const rect=detailDialog.value?.getBoundingClientRect?.();
  if(!rect||!(rect.width>0&&rect.height>0))return;
  const margin=8,left=Math.max(margin,Math.min(rect.left,window.innerWidth-margin-rect.width)),top=Math.max(margin,Math.min(rect.top,window.innerHeight-margin-rect.height));
  const x=detailDrag.value.x+left-rect.left,y=detailDrag.value.y+top-rect.top;
  if(x!==detailDrag.value.x||y!==detailDrag.value.y){endDetailDrag();detailDrag.value={x,y};}
 }
 // 拖动仅作用于宿主标题栏空白处，移动范围限制在视口内，避免把弹窗拖出可见区域。
 function startDetailDrag(event){
  if(event.button!==0||!canDragDetail())return;
  if(event.target?.closest?.('button'))return;
  event.preventDefault();
  const target=event.currentTarget;
  try{target.setPointerCapture(event.pointerId);}catch{return;}
  const rect=detailDialog.value?.getBoundingClientRect?.();
  detailDragSession={target,pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,originX:detailDrag.value.x,originY:detailDrag.value.y,rect};
  detailDragging.value=true;
 }
 function moveDetailDrag(event){
  const session=detailDragSession;if(!session||session.pointerId!==event.pointerId)return;
  if(!canDragDetail()){endDetailDrag(event);return;}
  event.preventDefault();event.stopPropagation();
  let dx=session.originX+(event.clientX-session.startX),dy=session.originY+(event.clientY-session.startY);
  const rect=session.rect;
  if(rect&&rect.width>0&&rect.height>0){
   const margin=8,vw=window.innerWidth,vh=window.innerHeight;
   const baseLeft=rect.left-session.originX,baseTop=rect.top-session.originY;
   const minX=margin-baseLeft,maxX=vw-margin-baseLeft-rect.width;
   const minY=margin-baseTop,maxY=vh-margin-baseTop-rect.height;
   dx=minX<=maxX?Math.min(Math.max(dx,minX),maxX):0;
   dy=minY<=maxY?Math.min(Math.max(dy,minY),maxY):0;
  }
  detailDrag.value={x:Math.round(dx),y:Math.round(dy)};
 }
 const canResizeDetail=()=>detailActive.value&&detail.value.resizable===true&&!fullscreen.value&&window.innerWidth>720;
 // 捕获指针后可跨 iframe 连续拖拽；关闭、取消与禁用时释放，避免残留操作。
 function endDetailResize(){const session=detailResizeSession;if(session)saveDetailBounds();detailResizeSession=null;detailResizing.value=false;if(session)try{session.target.releasePointerCapture(session.pointerId);}catch{}}
 function startDetailResize(event){
  if(event.button!==0||!canResizeDetail())return;
  event.preventDefault();event.stopPropagation();endDetailResize();
  const rect=detailDialog.value?.getBoundingClientRect();if(!rect)return;
  try{event.currentTarget.setPointerCapture(event.pointerId);}catch{return;}
  detailResizeSession={target:event.currentTarget,pointerId:event.pointerId,x:event.clientX,y:event.clientY,width:rect.width,height:rect.height};detailResizing.value=true;
 }
 // 居中弹窗的边缘移动是宽高变化的一半；沿用百分比单位，使拖拽后仍能响应视口变化。
 function resizeDetailTo(width,height){
  const options={},o=detail.value;
  const bounds={
   width:{min:Number.isFinite(o.minWidth)?o.minWidth:240,limit:Number.isFinite(o.maxWidth)?o.maxWidth:Infinity,hard:1920},
   height:{min:Number.isFinite(o.minHeight)?o.minHeight:160,limit:Number.isFinite(o.maxHeight)?o.maxHeight:Infinity,hard:1440},
  };
  for(const [key,pixels,viewport]of [['width',width,window.innerWidth],['height',height,window.innerHeight]]){
   const b=bounds[key],percent=typeof o[key]==='string';
   const max=Math.max(1,Math.min(viewport-40,percent?b.limit:Math.min(b.hard,b.limit)));
   const min=Math.max(1,Math.min(b.min,max));
   const size=Math.max(min,Math.min(max,pixels));
   options[key]=percent?(Math.floor(size/viewport*100000)/1000)+'%':Math.round(size);
  }
  setDetailOptions(options,true);
  void nextTick().then(()=>detailMedia?.sync());
 }
 function moveDetailResize(event){
  const session=detailResizeSession;if(!session||session.pointerId!==event.pointerId)return;
  if(!canResizeDetail()){endDetailResize();return;}
  event.preventDefault();event.stopPropagation();resizeDetailTo(session.width+2*(event.clientX-session.x),session.height+2*(event.clientY-session.y));
 }
 function resizeDetailKey(event){
  if(!canResizeDetail()||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
  event.preventDefault();event.stopPropagation();const rect=detailDialog.value?.getBoundingClientRect();if(!rect)return;
  const step=event.shiftKey?50:10;resizeDetailTo(rect.width+(event.key==='ArrowRight'?step:event.key==='ArrowLeft'?-step:0),rect.height+(event.key==='ArrowDown'?step:event.key==='ArrowUp'?-step:0));
  void nextTick().then(saveDetailBounds);
 }
 /** 网页版在拿到真实源码后再拦截带匹配规则的组件；预览与扩展内始终正常运行。 */
 function syncWebLocked(source){webLocked.value=!props.preview&&!IS_EXTENSION&&scriptPageCapable(source||'');}
 // 卡片视觉层由宿主代改：脚本在无同源沙箱中拿不到真实 DOM，只能提交外观修改。
 const CARD_BLOCKED=new Set(['position','inset','inset-block','inset-inline','top','right','bottom','left','z-index','width','height','min-width','min-height','max-width','max-height','margin','margin-top','margin-right','margin-bottom','margin-left','display','visibility','pointer-events','overflow','overflow-x','overflow-y']);
 const cardState={styles:new Set(),classes:new Set(),attributes:new Set()};
 // 桌面卡片外壳是 iframe 的直接父节点 .app-item-icon；文件夹子项和编辑器预览也取直接父节点。
 const cardLayer=()=>anchor.value?.parentElement||null;
 const cardKebab=value=>{const text=typeof value==='string'?value.trim():'';const name=text.startsWith('--')?text:text.replace(/[A-Z]/g,letter=>'-'+letter.toLowerCase());return name.length<=64&&/^(?:--[a-zA-Z0-9_-]+|[a-z][a-z0-9-]*)$/.test(name)?name:'';};
 const cardToken=value=>{const text=typeof value==='string'?value.trim():'';return text.length<=64&&/^-?[a-zA-Z_][a-zA-Z0-9_-]*$/.test(text)?text:'';};
 const cardAttribute=value=>{const text=typeof value==='string'?value.trim():'';return text.length<=64&&/^[a-z][a-z0-9-]*$/.test(text)&&!['class','id','style','slot'].includes(text)&&!/^on/.test(text)?text:'';};
 /** 应用一条卡片修改；非法或越界请求直接忽略，脚本侧已同步校验并报错。 */
 function applyCard(value){
  if(!value||typeof value.action!=='string')return;
  const menuId=props.preview?'':String(props.data.id||'');
  if(value.action==='menu-add'){if(menuId)registerCardMenu(menuId,value.item,()=>post({type:'xtab-script:menuClick',id:value.item?.id}));return;}
  if(value.action==='menu-update'){if(menuId)updateCardMenu(menuId,value.id,value.patch);return;}
  if(value.action==='menu-remove'){if(menuId)unregisterCardMenu(menuId,value.id);return;}
  if(value.action==='menu-clear'){if(menuId)clearCardMenu(menuId);return;}
  const element=cardLayer();if(!element)return;
  if(value.action==='style'){
   const name=cardKebab(value.name),text=typeof value.value==='string'?value.value.trim():typeof value.value==='number'?String(value.value):'';
   if(!name||!text||text.length>2000||CARD_BLOCKED.has(name)||cardState.styles.size>=32&&!cardState.styles.has(name))return;
   element.style?.setProperty(name,text,value.priority==='important'?'important':'');cardState.styles.add(name);return;
  }
  if(value.action==='style-remove'){const name=cardKebab(value.name);if(!name)return;element.style?.removeProperty(name);cardState.styles.delete(name);return;}
  if(value.action==='class-add'||value.action==='class-remove'){
   for(const token of Array.isArray(value.names)?value.names.slice(0,32):[]){const name=cardToken(token);if(!name)continue;
    if(value.action==='class-add'){if(cardState.classes.size>=32&&!cardState.classes.has(name))continue;element.classList?.add(name);cardState.classes.add(name);}
    else{element.classList?.remove(name);cardState.classes.delete(name);}
   }return;
  }
  if(value.action==='attribute'){
   const name=cardAttribute(value.name),text=typeof value.value==='string'?value.value:'';
   if(!name||text.length>500||cardState.attributes.size>=16&&!cardState.attributes.has(name))return;
   element.setAttribute(name,text);cardState.attributes.add(name);return;
  }
  if(value.action==='attribute-remove'){const name=cardAttribute(value.name);if(!name)return;element.removeAttribute(name);cardState.attributes.delete(name);}
 }
 /** 停止或重启脚本时撤销全部卡片修改，新实例从默认外观开始。 */
 function clearCard(){
  const element=cardLayer();
  if(element){for(const name of cardState.styles)element.style?.removeProperty(name);for(const name of cardState.classes)element.classList?.remove(name);for(const name of cardState.attributes)element.removeAttribute(name);}
  cardState.styles.clear();cardState.classes.clear();cardState.attributes.clear();
  if(!props.preview)clearCardMenu(String(props.data.id||''));
 }
 let run=crypto.randomUUID(),host,previousFocus,restarting=false,restartQueued=false,stopping,disposedReply,cleanupTimer,activeWindow,destroying=false,debugSink=null,overrideSource='',unregisterCard=null,initializing=false;
let detailHost=null,detailRun='',detailLoadingTimer=0,activeInit=null,activePackageKey='';
// 外置详情窗口：画中画或独立浮出窗口内承载独立详情沙箱，不能移动原 iframe，只新建同 URL 沙箱并通过当前宿主转发 RPC。
let externalDetail=null;
// 卡片/详情各自的后台连接与跨页面广播通道；只转发到当前存活的沙箱实例。
let cardBackground=null,cardPageChannel=null,detailBackground=null,detailPageChannel=null;
let cardMedia=null,detailMedia=null;
let detailCloseGuard=false,detailClosePending=null,detailCloseTask=null,detailOpenGeneration=0;
// 卡片与详情只通过内存传递数据：打开时带入详情，关闭时回传卡片，不写入存储。
let detailOpenData=null,detailCurrentData=undefined;
const detailCloseError=ref(''),detailClosing=ref(false);
const post=value=>frame.value?.contentWindow?.postMessage({run,...value},'*');
// 当前详情沙箱所在的 iframe：外置窗口优先，普通页内弹窗回落到 dialog 内 iframe。
const detailFrameNode=()=>externalDetail?.frame||detailFrame.value;
// 外置详情窗口需要显式关闭，页面卸载和宿主停止时都不能留下独立窗口。
// 外置窗口内的沙箱 parent 是独立窗口本身，消息需经窗口内的桥接脚本转发，来源校验才能通过。
function postDetailRaw(payload){
 const ext=externalDetail;
 if(ext){try{ext.win.postMessage({__xtabDetailHost:true,payload},'*');}catch{} return;}
 const target=detailFrame.value?.contentWindow;
 if(detailActive.value&&detailRun&&target)try{target.postMessage(payload,'*');}catch{}
}
const detailPost=value=>{if(detailActive.value&&detailRun)postDetailRaw({run:detailRun,...value});};
/** 画中画或独立窗口形态按详情尺寸选项换算初始窗口尺寸。 */
function detailWindowSize(o={}){
 const length=(value,fallback,available)=>{if(typeof value==='number'&&Number.isFinite(value))return value;if(typeof value==='string'&&/^\d+(?:\.\d+)?%$/.test(value))return Math.round(parseFloat(value)/100*available);return fallback;};
 const viewportW=window.innerWidth||960,viewportH=window.innerHeight||760;
 let width=length(o.width,960,viewportW),height=length(o.height,760,viewportH);
 if(Number.isFinite(o.minWidth))width=Math.max(width,o.minWidth);
 if(Number.isFinite(o.maxWidth))width=Math.min(width,o.maxWidth);
 if(Number.isFinite(o.minHeight))height=Math.max(height,o.minHeight);
 if(Number.isFinite(o.maxHeight))height=Math.min(height,o.maxHeight);
 return{width:Math.max(240,Math.min(1920,Math.round(width))),height:Math.max(160,Math.min(1440,Math.round(height)))};
}
/** 外置详情窗口底色：优先详情选项，其次宿主主题变量，最后按明暗主题兜底。 */
function externalDetailColors(o={}){
 const read=(name,fallback)=>{try{const value=globalThis.getComputedStyle?.(document.documentElement)?.getPropertyValue?.(name)?.trim();if(value)return value;}catch{}return fallback;};
 const dark=theme?.value==='dark';
 return{background:o.background||read('--d-bg',dark?'#141c29':'#fff'),color:o.color||read('--d-main',dark?'#e6ecff':'#183153')};
}
/** 外置窗口没有 Vue 外壳，加载与错误提示由宿主直接同步到窗口内节点。 */
function syncExternalDetail(){
 const ext=externalDetail;if(!ext)return;
 let colors={background:'#fff',color:'#183153'};try{colors=externalDetailColors(detail.value);}catch{}
 try{
  ext.wrapper.style.background=colors.background;
  ext.content.style.padding=Number.isFinite(detail.value.padding)?detail.value.padding+'px':'0px';
  const headerVisible=detail.value.header===true&&!ownDetailHeader.value;
  if(ext.header)ext.header.style.display=headerVisible?'flex':'none';
  if(ext.header)ext.header.style.color=colors.color;
  if(ext.title)ext.title.textContent=detail.value.title||metadata.value.name||'';
  if(ext.frame)ext.frame.title=detail.value.title||metadata.value.name||'组件';
  if(ext.loading){ext.loading.style.display=detailActive.value&&detailLoading.value&&!detailError.value?'flex':'none';ext.loading.style.color=colors.color;}
  if(ext.error){ext.error.style.display=detailError.value?'flex':'none';if(ext.errorText)ext.errorText.textContent=detailError.value||'';}
  ext.doc.title=(detail.value.title||metadata.value.name||'组件')+' · 详情';
 }catch{}
}
/** 在画中画或独立浮出窗口内搭建详情容器，并把沙箱消息继续路由回当前宿主。 */
function mountExternalDetail(win,form){
 let doc;try{doc=win.document;}catch{return false;}
 if(!doc)return false;
 if(!doc.body){const body=doc.createElement('body');doc.documentElement.appendChild(body);}
 const make=(tag,styles)=>{const node=doc.createElement(tag);if(styles)node.style.cssText=styles;return node;};
 try{doc.documentElement.style.cssText='width:100%;height:100%;margin:0;overflow:hidden;';doc.body.style.cssText='width:100%;height:100%;margin:0;overflow:hidden;';doc.body.replaceChildren?.();doc.addEventListener?.('contextmenu',event=>event.preventDefault(),true);}catch{return false;}
 const wrapper=make('div','display:flex;flex-direction:column;width:100%;height:100%;min-width:0;min-height:0;box-sizing:border-box;overflow:hidden;');
 const headerVisible=detail.value.header===true&&!ownDetailHeader.value;
 let header=null,title=null;
 if(headerVisible){
  header=make('div','display:none;align-items:center;justify-content:space-between;gap:12px;flex:0 0 auto;min-height:48px;padding:8px 12px 8px 18px;border-bottom:1px solid rgba(128,128,128,0.25);box-sizing:border-box;');
  title=make('strong','min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;');
  header.append(title);
  const actions=make('div','display:flex;align-items:center;gap:6px;flex:none;');
  if(detail.value.showClose!==false){
   const close=make('button','flex:none;width:32px;height:32px;border:0;border-radius:8px;background:rgba(128,128,128,0.18);color:inherit;font-size:24px;line-height:1;cursor:pointer;');
   close.type='button';close.textContent='×';close.setAttribute('aria-label','关闭详情');close.addEventListener('click',()=>requestDetailClose());
   actions.append(close);
  }
  header.append(actions);
 }
 const content=make('div','position:relative;flex:1 1 0;min-height:0;min-width:0;display:flex;flex-direction:column;box-sizing:border-box;overflow:hidden;');
 const frameEl=doc.createElement('iframe');
 frameEl.style.cssText='display:block;width:100%;height:100%;flex:1 1 0;min-width:0;min-height:0;border:0;background:transparent;';
 frameEl.setAttribute('sandbox','allow-scripts');frameEl.setAttribute('data-xtab-detail-frame','');frameEl.referrerPolicy='no-referrer';frameEl.title=detail.value.title||metadata.value.name||'组件';
 const loading=make('div','position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:10px;font-size:13px;pointer-events:none;');
 loading.textContent='正在加载 '+(detail.value.title||metadata.value.name||'组件');
 const error=make('div','position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:16px;box-sizing:border-box;text-align:center;font-size:13px;background:#fff4f2;color:#b73826;');
 const errorTitle=make('strong','font-size:13px;');errorTitle.textContent='脚本运行出错';
 const errorText=make('span','');error.append(errorTitle,errorText);
 content.append(frameEl,loading,error);
 wrapper.append(...(header?[header]:[]),content);
 doc.body.append(wrapper);
 // 注入同源桥接脚本，把宿主发往本窗口的消息转交给沙箱 iframe。
 try{
  const bridge=doc.createElement('script');
  bridge.src=new URL('/sandbox/detail-window.js',location.origin).href;
  (doc.head||doc.documentElement).append(bridge);
 }catch{}
 let frameUrl=SANDBOX_PAGE_URL;try{frameUrl=new URL(SANDBOX_PAGE_URL,location.href).href;}catch{}
 const ext={form,win,doc,frame:frameEl,header,title,loading,error,errorText,wrapper,content,pageHide:null};
 const onPageHide=()=>{if(externalDetail!==ext)return;closeDetail(undefined,true).catch(()=>{});};
 ext.pageHide=onPageHide;
 frameEl.addEventListener('load',initializeDetail);
 win.addEventListener('message',receive);
 win.addEventListener('pagehide',onPageHide);
 externalDetail=ext;
 detailRun=crypto.randomUUID();detailActive.value=true;view.value='detail';detailLoading.value=true;detailReady.value=false;detailError.value='';fullscreen.value=false;
 detailBootSeen=false;detailFrameRatio.value=1;
 pauseCard();
 syncExternalDetail();
 try{queueDetail(()=>{frameEl.src=frameUrl;});}catch{
  externalDetail=null;detailRun='';detailActive.value=false;detailLoading.value=false;view.value='card';
  try{win.removeEventListener('message',receive);win.removeEventListener('pagehide',onPageHide);}catch{}
  resumeCard();
  return false;
 }
 return true;
}
/** 打开外置详情窗口；浏览器不支持或用户未激活导致打开失败时回退普通页内详情弹窗。 */
async function openExternalDetail(form,generation){
 if(props.preview||!IS_EXTENSION)return openDetail();
 const size=detailWindowSize(detail.value);
 previousFocus=globalThis.document?.activeElement;
 if(form==='popup'){
  let win=null;
  try{
   const base=String(props.data.id||'widget').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,24)||'widget';
   const sx=Number.isFinite(window.screenX)?window.screenX:0,sy=Number.isFinite(window.screenY)?window.screenY:0;
   const ow=window.outerWidth||window.innerWidth||size.width,oh=window.outerHeight||window.innerHeight||size.height;
   const left=Math.max(0,Math.round(sx+(ow-size.width)/2)),top=Math.max(0,Math.round(sy+(oh-size.height)/2));
   win=window.open('','xtab-detail-'+base+'-'+crypto.randomUUID().slice(0,8),'popup=yes,resizable=yes,width='+size.width+',height='+size.height+',left='+left+',top='+top);
  }catch{win=null;}
  if(!win||win.closed)return openDetail();
  let mounted=false;try{mounted=mountExternalDetail(win,'popup');}catch{mounted=false;}
  if(mounted)return;
  try{win.close();}catch{}
  return openDetail();
 }
 const api=window.documentPictureInPicture;
 if(!api||typeof api.requestWindow!=='function')return openDetail();
 let win=null;
 try{win=await api.requestWindow({width:size.width,height:size.height});}catch{win=null;}
 // 窗口申请不可取消；停止、卸载或新打开使迟到结果失效，失败也不能回退重开。
 if(generation!==detailOpenGeneration||destroying||stopping||restarting){try{win?.close();}catch{}return;}
 if(!win||win.closed)return openDetail();
 let mounted=false;try{mounted=mountExternalDetail(win,'pip');}catch{mounted=false;}
 if(mounted)return;
 try{win.close();}catch{}
 return openDetail();
}
 let observer,positionFrame,positionTimer,lastLayout='',stableRect='',stableFrames=0,radiusCache=NaN,radiusAt=0;
 // 每次布局更新重新限制浮窗总面积，窗口缩小时不能放大成整屏遮罩。
 function canFloat(){return !compactLayout.value&&!props.preview&&surfaces.value.length>0&&surfaces.value.every(rect=>rect.width<=Math.min(360,Math.max(0,window.innerWidth-32)))&&surfaces.value.reduce((sum,rect)=>sum+rect.width*rect.height,0)<=window.innerWidth*window.innerHeight*.4;}
 // Popover 进入浏览器顶层而不移动 iframe，裁切区域外的点击自然交还桌面。
 function syncSurfaces(){if(destroying||stopping||restarting)return;if(!canResizeDetail())endDetailResize();if(!canDragDetail())endDetailDrag();if(fullscreen.value||window.innerWidth<=720)resetDetailDrag();else scheduleDetailClamp();cardMedia?.sync();detailMedia?.sync();const element=surface.value,rect=anchor.value?.getBoundingClientRect?.();clip.value=notesClipPath(rect,surfaces.value,window.innerWidth,window.innerHeight);const floating=canFloat()&&view.value==='card';surfaceActive.value=floating;if(element){let visible=false;try{visible=!!element.matches?.(':popover-open')}catch{}if(floating){if(!visible){try{element.showPopover?.()}catch{/* 内置浏览器不支持顶层浮层时退回普通容器，不能把卡片一起隐藏。*/try{element.removeAttribute?.('popover')}catch{}}}}else if(visible){try{element.hidePopover?.()}catch{}}}const next=layout(),key=JSON.stringify(next);frameLayout.value=next;if(key!==lastLayout){lastLayout=key;post({type:'xtab-script:layout',layout:next});}const rectKey=rect?`${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.width)},${Math.round(rect.height)}`:'';  if(rectKey===stableRect)stableFrames+=1;else{stableRect=rectKey;stableFrames=0;}if(floating&&typeof requestAnimationFrame==='function'){if(stableFrames<8){if(positionTimer){clearTimeout(positionTimer);positionTimer=0;}if(positionFrame==null)positionFrame=requestAnimationFrame(()=>{positionFrame=null;syncSurfaces();});}else if(positionFrame==null&&!positionTimer)positionTimer=setTimeout(()=>{positionTimer=0;syncSurfaces();},100);}else{if(positionFrame!=null){cancelAnimationFrame(positionFrame);positionFrame=null;}if(positionTimer){clearTimeout(positionTimer);positionTimer=0;}}}
 function clearSurfaces(){surfaces.value=[];surfaceActive.value=false;lastLayout='';stableRect='';stableFrames=0;if(positionFrame!=null){cancelAnimationFrame(positionFrame);positionFrame=null;}if(positionTimer){clearTimeout(positionTimer);positionTimer=0;}if(surface.value?.matches?.(':popover-open'))try{surface.value.hidePopover()}catch{}}
 // 点击组件以外的桌面区域时通知沙箱关闭内部下拉；组件收起后再由 surfaces 流程隐藏浮层。
 let outsideTimer=0;
 const onOutsidePointer=event=>{
  if(destroying)return;
  if(anchor.value?.contains?.(event.target))return;
  post({type:'xtab-script:outside'});
  clearTimeout(outsideTimer);
  // 组件未响应时兜底收起浮层。
  outsideTimer=setTimeout(()=>{if(surfaceActive.value)clearSurfaces();},350);
 };
 globalThis.document?.addEventListener?.('pointerdown',onOutsidePointer,true);
 // 预览调试回传编辑器；桌面卡片只在调试会话连接后回传，正常使用不采集日志。
 const debugEvent=value=>{if(destroying)return;if(props.preview&&props.debug)props.onDebug?.({...value,run});debugSink?.({...value,run});};
 // 就绪仅由沙箱 ready 消息确认，弹窗可见与业务数据加载是不同状态。
 const status=()=>{const rect=detailDialog.value?.getBoundingClientRect?.();const external=!!externalDetail;return{view:view.value,running:cardMounted.value&&running.value,static:!!staticRecord.value,ready:cardReady.value&&!error.value,error:error.value,run,debug:!!debugSink,override:!!overrideSource,detail:{form:external?externalDetail.form:'dialog',open:detailActive.value&&(external||!!detailDialog.value?.open),loading:detailLoading.value,ready:detailReady.value&&!detailError.value,error:detailError.value,fullscreen:detailActive.value&&(fullscreen.value||window.innerWidth<=720),fullscreenRequested:fullscreen.value,header:detail.value.header===true&&!ownDetailHeader.value,title:detail.value.title||metadata.value.name||'',mask:detail.value.mask!==false,maskBlur:detail.value.mask!==false&&detail.value.maskBlur!==false,showClose:detail.value.showClose!==false,showOpenPage:detail.value.showOpenPage!==false,showFullscreen:detail.value.showFullscreen!==false,draggable:canDragDetail(),dragging:detailDragging.value,align:detail.value.align||'center',animation:detail.value.animation!==false,lockScroll:detail.value.lockScroll!==false,restoreFocus:detail.value.restoreFocus!==false,resizable:canResizeDetail(),resizing:detailResizing.value,options:{...detail.value},bounds:!external&&detailActive.value&&rect?{x:rect.left,y:rect.top,width:rect.width,height:rect.height}:null}};};
 expose?.({changeView,updateDetail,stop:async()=>{await stop();running.value=false;},status});
 // 卡片宿主在详情打开期间停止轮询与存储检查，关闭详情后按原参数恢复。
 function pauseCard(){try{host?.pause?.();}catch{}}
 // 展示卡片在详情操作结束后重新读取，保留旧画面；纯入口无需重建。
 function resumeCard(){try{host?.resume?.();}catch{}if(cardMounted.value&&!declaredStatic)scheduleCover();if(!cardMounted.value&&(!staticRecord.value||staticRecord.value.mode==='cover'||staticRecord.value.refreshOnDetailClose)){cardWakeScheduler.remove(wakeKey);void wakeCard('refresh');}else scheduleStaticWake();}
 function destroyDetail(){
  detailOpenGeneration++;
  detailAbort?.abort();detailBootFinish?.();detailMounted.value=false;releaseDetailPackage?.();releaseDetailPackage=null;
  detailClosePending?.finish(false);detailCloseGuard=false;detailCloseError.value='';
  endDetailResize();resetDetailDrag();
  try{detailBackground?.dispose();}catch{};detailBackground=null;
  try{detailPageChannel?.dispose();}catch{};detailPageChannel=null;
  const ext=externalDetail,current=detailHost,target=detailRun?detailFrameNode()?.contentWindow:null,id=detailRun;
  if(target&&id)try{postDetailRaw({type:'xtab-script:dispose',run:id});}catch{}
  externalDetail=null;
  if(ext){
   try{ext.win.removeEventListener('message',receive);}catch{}
   try{ext.win.removeEventListener('pagehide',ext.pageHide);}catch{}
  }
  detailHost=null;detailRun='';detailOpenData=null;detailCurrentData=undefined;clearTimeout(detailLoadingTimer);detailLoadingTimer=0;
  if(current)try{current.stop();}catch{}
  try{detailMedia?.destroy();}catch{};detailMedia=null;
  if(ext)try{ext.win.close();}catch{}
  detailActive.value=false;detailLoading.value=false;detailReady.value=false;detailError.value='';fullscreen.value=false;view.value='card';
  detailBootSeen=false;detailFrameRatio.value=1;
  updateScrollLock();
  if(detailDialog.value?.open)try{detailDialog.value.close();}catch{}
 }
 async function openDetail(form){
  if(webLocked.value||props.data.config.scriptEnabled===false)throw Error('组件已停用');
  if(destroying||stopping||restarting)return;
  if(detailActive.value)return;
  const generation=++detailOpenGeneration;
  if(form==='pip'||form==='popup'){
   try{await openExternalDetail(form,generation);}catch(reason){if(generation===detailOpenGeneration){destroyDetail();resumeCard();}throw reason;}
   return;
  }
  previousFocus=globalThis.document?.activeElement;
  view.value='detail';fullscreen.value=detail.value.fullscreen===true;detailError.value='';detailReady.value=false;detailLoading.value=true;detailRevision.value++;
  detailRun=crypto.randomUUID();detailActive.value=true;pauseCard();updateScrollLock();queueDetail();
  await nextTick();if(generation!==detailOpenGeneration||destroying||stopping||restarting)return;syncSurfaces();
  const element=detailDialog.value;
  try{if(!element)throw Error('详情容器尚未挂载');if(!element.open)element.showModal();}catch(reason){destroyDetail();resumeCard();throw reason;}
  await restoreDetailBounds();

 }
 // 等待当前详情的关闭前保存；重复关闭共用一次请求，超时或失败保留原窗口。
 function closeDetail(data,force,destination){
  if(detailCloseTask)return detailCloseTask;
  const currentRun=detailRun;detailCloseError.value='';detailClosing.value=true;
  detailCloseTask=(async()=>{
   try{
    if(detailCloseGuard&&detailActive.value&&!force){
     const allowed=await new Promise((resolve,reject)=>{
      const token=crypto.randomUUID(),timer=setTimeout(()=>finish(false,'关闭前同步超时，请重试'),15000);
      function finish(ok,error){clearTimeout(timer);detailClosePending=null;error?reject(Error(error)):resolve(ok);}
      detailClosePending={token,finish};detailPost({type:'xtab-script:beforeDetailClose',token});
     });
     if(!allowed||detailRun!==currentRun)return;
    }
    // 显式传入的关闭数据优先，否则使用详情通过 GM_setDetailData 更新的最新数据。
    const closeData=jsonValue(data!==undefined?data:(detailCurrentData===undefined?null:detailCurrentData));
    // 详情导航沿用保存保护，销毁旧实例后直接打开下一详情，不短暂恢复卡片。
    if(destination){
     destroyDetail();setDetailOptions(destination.options);detailOpenData=destination.data;
     try{await openDetail(destination.form);}catch(reason){resumeCard();throw reason;}
     return;
    }
    destroyDetail();resumeCard();await nextTick();syncSurfaces();
    // 详情正常关闭后通知卡片，卡片仍未销毁且 run 未变化时才投递。
    if(currentRun&&!destroying&&!stopping&&!restarting)post({type:'xtab-script:detailClose',data:closeData});
    if(previousFocus?.isConnected&&detail.value.restoreFocus!==false)previousFocus.focus();
   }catch(reason){if(detailRun===currentRun)detailCloseError.value=String(reason?.message||reason);throw reason;}
   finally{detailClosing.value=false;detailCloseTask=null;}
  })();
  return detailCloseTask;
 }
 // UI 入口由外壳展示关闭错误，RPC 调用仍向调用方返回拒绝。
 function requestDetailClose(){void closeDetail().catch(()=>{});}
 /** 局部修改已打开的详情，保留其他选项并等待 Vue 更新实际外壳。 */
 async function updateDetail(options){
  if(!detailActive.value)throw Error('详情未打开，请先打开详情');
  if(options?.fullscreen===true)saveDetailBounds();
  setDetailOptions(options,true);
  if(typeof options?.fullscreen==='boolean')setDetailFullscreen(options.fullscreen,options.fullscreen===true);
  await nextTick();
  detailMedia?.sync();
  syncExternalDetail();
 }
 // 详情实例自己的视图请求：关闭详情、切换全屏或只更新标题与尺寸选项。
function detailRequest(target,params){
  // 详情内调用 GM_setDetailData 只更新内存中的关闭回传数据，不写入组件存储。
  if(params?.action==='data'){if(!detailActive.value)throw Error('详情未打开');detailCurrentData=jsonValue(params.data??null);return;}
  if(params?.action==='update')return updateDetail(params.options);
  if(typeof params?.fullscreen==='boolean'){setDetailFullscreen(params.fullscreen);return;}
  if(target==='card')return closeDetail(params?.data);
  if(target==='detail'&&params?.form){
   if(!['dialog','pip','popup'].includes(params.form))throw Error('详情形态无效');
   // 先完整校验目标，坏参数不能导致当前编辑窗口消失。
   const previous=detail.value;let options;
   const incoming=params.form==='dialog'?normalizeDetailOptions(params.options||{}):(params.options||{});
   try{setDetailOptions(incoming);options={...(params.form==='pip'?{mask:false,maskBlur:false,shadow:false}:{}),...detail.value};}finally{detail.value=previous;}
   const destination={form:params.form,options,data:jsonValue(params.data??null)};
   return closeDetail(undefined,false,destination);
  }
  if(target==='detail')return updateDetail(params?.options||{});
  throw Error('视图无效');
}
 async function initializeDetail(event){
  if(webLocked.value||destroying||restarting||stopping||!detailActive.value||detailHost||detailInitializing===detailRun||event?.target&&event.target!==detailFrameNode())return;
  const currentRun=detailRun,target=detailFrameNode()?.contentWindow;
  if(!currentRun||!target)return;
  const valid=()=>detailActive.value&&detailRun===currentRun&&!destroying&&!stopping&&!restarting;
  let prepared;detailInitializing=currentRun;
  try{const release=await retainPluginPackage(packageKeyOf(props.data.config));if(!valid()){release();return;}releaseDetailPackage?.();releaseDetailPackage=release;prepared=activeInit||await prepareRuntime(valid);if(!prepared||!valid())return;}catch(reason){if(valid()){detailError.value=String(reason?.message||reason);detailLoading.value=false;detailBootFinish?.();}return;}
  // 详情暂停卡片后接管同一轮询缓存，关闭后卡片恢复即可读取详情更新的结果。
  try{detailMedia?.destroy();}catch{}
  detailMedia=createScriptMedia({getFrame:()=>detailFrameNode(),notify:(mediaId,event,data)=>{if(detailActive.value&&detailRun===currentRun)detailPost({type:'xtab-script:mediaEvent',mediaId,event,data});}});
  const currentMedia=detailMedia;
  try{detailBackground?.dispose();}catch{};detailBackground=typeof createBackgroundBridge==='function'&&!props.preview?createBackgroundBridge(String(props.data.id),{onBroadcast:data=>{if(detailActive.value&&detailRun===currentRun)detailPost({type:'xtab-script:backgroundBroadcast',data});},onState:info=>{if(detailActive.value&&detailRun===currentRun)detailPost({type:'xtab-script:backgroundState',...info});}}):null;
  try{detailPageChannel?.dispose();}catch{};detailPageChannel=typeof createPageChannel==='function'&&!props.preview?createPageChannel(String(props.data.id),data=>{if(detailActive.value&&detailRun===currentRun)detailPost({type:'xtab-script:pageMessage',data});}):null;detailPageChannel?.start?.();
  detailHost=createScriptHost({component:props.data.id+':detail',cacheComponent:props.data.id,storageComponent:props.data.scriptStorageId||props.data.id,runId:currentRun,preview:!!props.preview,initialStorage:{},readFile:params=>readPluginFile(prepared.packageKey,params?.path,params?.mode),send:value=>{if(detailActive.value&&detailRun===currentRun)detailPost(value);},onDetail:detailRequest,onNotify:showNotify,onPage:params=>{const action=params?.action;if(action==='open'||action==='set'){openPage(params.route||'');return;}throw Error('页面操作无效');},onRoute:params=>{const action=params?.action;if(action==='get')return '';if(action==='set'){openPage(params.route||'');return;}throw Error('页面路由操作无效');},onMedia:params=>currentMedia.handle(params),onBackground:params=>props.preview?Promise.reject(Error('预览不支持后台运行')):detailBackground?detailBackground.handleService(params):Promise.reject(Error('当前环境不支持后台运行')),onError:reason=>{if(detailActive.value&&detailRun===currentRun){detailError.value=String(reason?.message||reason);detailLoading.value=false;syncExternalDetail();}}});
  if(detailActive.value&&detailRun===currentRun)postDetailRaw({run:currentRun,type:'xtab-script:init',code:prepared.code,metadata:jsonValue(prepared.metadata),layout:jsonValue(layout()),view:'detail',preview:!!props.preview,debug:!!props.debug||!!debugSink,legacyBuiltin:prepared.legacyBuiltin,initialData:jsonValue({}),detailData:jsonValue(detailOpenData)});
  // 详情初始化后补一次视口测量，补偿移动端沙箱内部视口小于弹窗正文的情况。
  if(typeof window!=='undefined'&&window.innerWidth<=720)setTimeout(()=>{if(detailRun===currentRun&&detailActive.value&&!destroying)try{postDetailRaw({run:currentRun,type:'xtab-script:measure'});}catch{}},80);
 }
 async function changeView(target,params){
  if(params?.action==='update')return updateDetail(params.options);
  if(typeof params?.fullscreen==='boolean'){if(detailActive.value)setDetailFullscreen(params.fullscreen);return;}
  if(!['card','detail'].includes(target))throw Error('视图无效');
  if(target==='detail'){
   if(detailActive.value)return updateDetail(params?.options||{});
   restoredDetailBounds.value=false;
   const form=['pip','popup'].includes(params?.form)?params.form:'dialog';
   const options=normalizeDetailOptions(params?.options||{});
   if(typeof options!=='object'||Array.isArray(options))throw Error('详情选项必须为对象');
   // 画中画及其页内回退默认没有插件遮罩、模糊或投影，显式选项仍可覆盖。
   setDetailOptions(form==='pip'?{mask:false,maskBlur:false,shadow:false,...options}:options);
   detailOpenData=params&&Object.hasOwn(params,'data')?jsonValue(params.data):null;
   detailCurrentData=undefined;
   return openDetail(form);
  }
  return closeDetail();
 }
 // 等待沙箱完成同步清理后再移除 iframe；无响应的脚本不能永久阻止桌面删除。
 let releasePackage=null;
 function stop(){
  cancelCover();cardPainted.value=false;clearStatic();clearTimeout(staticTimer);bootFinish?.();life?.invalidate();finishRefresh();
  // 停止宿主即释放使用锁，详情与卡片共用同一份锁；页面退出也由浏览器兜底释放。
  releasePackage?.();releasePackage=null;
  clearSurfaces();clearCard();destroyDetail();cardReady.value=false;activeInit=null;host?.stop();host=null;try{cardBackground?.dispose();}catch{};cardBackground=null;try{cardPageChannel?.dispose();}catch{};cardPageChannel=null;try{cardMedia?.destroy();}catch{};cardMedia=null;if(stopping)return stopping;
  const target=activeWindow||frame.value?.contentWindow;if(!target)return Promise.resolve();
  stopping=new Promise(resolve=>{disposedReply=()=>{clearTimeout(cleanupTimer);disposedReply=null;resolve();};cleanupTimer=setTimeout(()=>disposedReply?.(),1000);target.postMessage({type:'xtab-script:dispose',run},'*');});return stopping;
 }
 function stopForImport(){clearCardSnapshots();void stop();}
 // 独立页沿用同一组件的桌面实例与存储；地址栏路由由页面宿主负责维护。
 function openPage(route=''){try{const uid=props.data.config.scriptUid||props.data.id;const href=pageUrl({base:location.origin+'/',instance:props.data.id,uid,route});if(globalThis.chrome?.tabs?.create)void chrome.tabs.create({url:href});else window.open(href,'_blank','noopener,noreferrer');}catch(reason){error.value=reason.message;}}
 // 连续重启合并到当前循环，保证最后一次源码和调试状态生效。
 async function restart(){
  if(destroying)return;
  clearPackageRetry();packageLoading.value=false;packageFailed.value=false;packageRetryAttempt=0;packageRetryRequested=false;
  if(restarting){restartQueued=true;return;}
  restarting=true;
  do{
   restartQueued=false;await stop();if(destroying)break;
   cardMounted.value=false;await nextTick();
   view.value='card';fullscreen.value=false;ownDetailHeader.value=false;run=crypto.randomUUID();stopping=null;activeWindow=null;error.value='';activeInit=null;running.value=props.data.config.scriptEnabled!==false;revision.value++;
   // iframe 即将重建，视口补偿比例与上报状态必须归零后重新测量。
   bootSeen=false;frameRatio.value=1;compactLayout.value=false;
   clearStatic();refreshConfig(true);
  }while(restartQueued);
  restarting=false;
 }
 // 探测沙箱文档是否仍在运行：iframe 重载后新文档不会回应，用于区分重复 load 与真实重载。
 const pings=new Map();
 function pingSandbox(timeout=300){
  const target=frame.value?.contentWindow;if(!target)return Promise.resolve(false);
  const token=crypto.randomUUID();
  return new Promise(resolve=>{
   let settled=false;
   const finish=value=>{if(settled)return;settled=true;pings.delete(token);clearTimeout(timer);resolve(value);};
   const timer=setTimeout(()=>finish(false),timeout);
   pings.set(token,()=>finish(true));
   try{target.postMessage({type:'xtab-script:ping',token},'*');}catch{finish(false);}
  });
 }
 // 卡片与详情共用源码解析，使用各自代次及包使用锁。
 async function prepareRuntime(valid,prepareVue){
  let source=overrideSource||props.source||'';
   const pluginId=typeof props.data.config.pluginId==='string'?props.data.config.pluginId.trim():'';
   const configPlugin=/^[A-Za-z0-9_-]{1,40}$/.test(pluginId)&&!pluginId.startsWith('local-');
   const local=props.data.config.localDraft===true||props.data.config.scriptShared===true||!configPlugin;
   // 本机组件源码只存放在本地草稿库，不进入桌面配置。
   if(local&&!source&&typeof window.__XTAB_SERVICE==='function'){
    const draftId=String(props.data.config.scriptUid||pluginId||'');
    if(draftId){try{const draft=await window.__XTAB_SERVICE('scriptDraft',{action:'read',id:draftId});if(typeof draft?.source==='string')source=draft.source;}catch{}}
    if(!valid())return;
   }
   // 依赖准备不等待本机使用锁，仍与缓存读取并行。
   try{if(scriptMetadata(source).vue)prepareVue?.();}catch{}
   // 仅识别项目交付过且逐字未改的内置模板，保留无法转换为原生组件的历史业务数据。
   const normalize=text=>typeof text==='string'?text.replace(/\r\n/g,'\n'):text;
   const legacy=[...BUILTINS,...LEGACY_BUILTINS].find(item=>item.id===props.data.config.builtinTemplate&&normalize(item.source)===normalize(source));
   // 云端组件源码不写入配置，卡片与详情统一按需下载或读取运行包缓存。
   if(!legacy&&!local&&typeof window.__XTAB_SERVICE==='function'){
    try{
     // 页面打开时的 init 已按版本/摘要更新本地包；挂载只读缓存，缺失时才回退网络。
     let runtime=null;
     try{runtime=await window.__XTAB_SERVICE('pluginPackage',{action:'runtimeCached',id:pluginId});}catch{}
     let localUsable=false;
     if(typeof source==='string'&&source)try{scriptMetadata(source);localUsable=true;}catch{}
     if(!runtime?.source&&(props.preview||props.data.config.pluginPackage===true||!localUsable)){
      if(!valid())return;
      packageLoading.value=true;
      const retry=packageRetryRequested;packageRetryRequested=false;
      // 正式实例缺包时直接补资源，更新检查统一由宿主版本列表负责。
      runtime=await window.__XTAB_SERVICE('pluginPackage',{action:props.preview?'runtime':'runtimeLocalFirst',id:pluginId,version:props.data.config.pluginVersion||'',openSource:props.data.config.pluginOpenSource!==false,...(retry?{retry:true}:{})});
     }
     if(!valid())return;
     const candidateVersion=typeof runtime?.version==='string'?runtime.version:'';
     const currentVersion=props.data.config.pluginVersion||'';
     const runtimeSource=typeof runtime?.source==='string'?runtime.source:'';
     // 运行包头部不完整时不能接管，否则沙箱只会得到「脚本开头必须包含完整头部」。
     let runtimeUsable=false;
     if(runtimeSource)try{scriptMetadata(runtimeSource);runtimeUsable=true;}catch{}
     if(runtimeUsable&&(!localUsable||!olderScriptVersion(scriptVersion(runtimeSource)||candidateVersion,scriptVersion(source)||currentVersion))&&!retiresWeatherSource(runtimeSource,source)){
      source=runtimeSource;
      try{if(scriptMetadata(source).vue)prepareVue?.();}catch{}
      const nextVersion=candidateVersion||currentVersion;
      if(!props.preview&&nextVersion!==currentVersion){
       if(typeof window.CustomEvent==='function'&&typeof window.dispatchEvent==='function')try{window.dispatchEvent(new window.CustomEvent('xtab:plugin-runtime',{detail:{pluginId,version:nextVersion}}));}catch{}
      }
     }
    }catch(reason){
     if(!valid())return;
     let localUsable=false;try{scriptMetadata(source);localUsable=!!source;}catch{}
     // 无可用源码或依赖包资源时等待重试，不能让残缺组件进入沙箱后报脚本错误。
     if(props.data.config.pluginPackage===true||!localUsable){packageFailed.value=true;packageLoading.value=false;schedulePackageRetry();return;}
     // 纯源码预览离线时仍可使用已有内容。
    }
    packageLoading.value=false;packageFailed.value=false;packageRetryAttempt=0;clearPackageRetry();
   }
   if(!source){error.value=local?'本地组件草稿缺失，请重新保存组件':'组件源码尚未就绪，请联网后重试';return;}
   // 相对路径资源在运行前内联为本机数据；开发者源码保持原始相对路径不变。
   const packageKey=props.data.config.pluginId||props.data.config.scriptUid||'';
   if(packageKey&&typeof resolvePluginSource==='function'){
    try{const resolved=await resolvePluginSource(packageKey,source);source=resolved.code;}catch{/* 资源缓存缺失时使用原源码 */}
   }
   if(!valid())return;
   const code=legacy?source:scriptSource(source);
   syncWebLocked(code);
   if(webLocked.value)return null;
   metadata.value=legacy?{name:props.data.name||legacy.name,description:legacy.description||legacy.name}:scriptMetadata(code);ownDetailHeader.value=weatherOwnHeader(code);
   return {code,metadata:{...metadata.value},legacyBuiltin:!!legacy,packageKey};
 }
 async function initialize(event){
  if(webLocked.value||destroying||restarting||stopping||!running.value||initializing===run||event?.target&&event.target!==frame.value)return;
  // 已初始化过的 iframe 再次 load 可能是文档重载：先探测存活，确认旧文档已失效后才重建宿主，避免卡片空白。
  if(host){
   if(await pingSandbox())return;
   if(stopping||restarting||destroying||!running.value||event?.target&&event.target!==frame.value)return;
   try{host.stop();}catch{}
   try{cardMedia?.destroy();}catch{};cardMedia=null;
   // 新文档必须重新上报就绪，不能继承被替换沙箱的状态。
   cardReady.value=false;
   host=null;activeInit=null;initializing=null;
  }
  activeWindow=frame.value?.contentWindow;
  const currentRun=run,target=activeWindow;
  // 初始化按运行代次隔离，旧资源请求不能阻塞新 iframe。
  initializing=currentRun;
  try{
   // Vue 下载与包使用锁并行，但两者都已进入启动队列名额。
   try{if(scriptMetadata(overrideSource||props.source||'').vue)post({type:'xtab-script:prepare',vue:true});}catch{}
   if(!releasePackage){const release=await retainPluginPackage(packageKeyOf(props.data.config));if(run!==currentRun||destroying){release();return;}releasePackage=release;}
   const prepared=await prepareRuntime(()=>run===currentRun&&!destroying&&!stopping&&!restarting&&running.value,()=>post({type:'xtab-script:prepare',vue:true}));
   if(!prepared||run!==currentRun||destroying){if(run===currentRun&&packageFailed.value)bootFinish?.();return;}
   const {code,packageKey,legacyBuiltin}=prepared;activePackageKey=packageKey;activeInit=prepared;
   try{cardMedia?.destroy();}catch{}
   cardMedia=createScriptMedia({getFrame:()=>frame.value,notify:(mediaId,event,data)=>{if(run===currentRun)post({type:'xtab-script:mediaEvent',mediaId,event,data});}});
   const currentMedia=cardMedia;
   try{cardBackground?.dispose();}catch{};cardBackground=typeof createBackgroundBridge==='function'&&!props.preview?createBackgroundBridge(String(props.data.id),{onBroadcast:data=>{if(run===currentRun)post({type:'xtab-script:backgroundBroadcast',data});},onState:info=>{if(run===currentRun)post({type:'xtab-script:backgroundState',...info});}}):null;
   try{cardPageChannel?.dispose();}catch{};cardPageChannel=typeof createPageChannel==='function'&&!props.preview?createPageChannel(String(props.data.id),data=>{if(run===currentRun)post({type:'xtab-script:pageMessage',data});}):null;cardPageChannel?.start?.();
   host=createScriptHost({freezeCard:!props.preview&&!props.debug&&!debugSink&&!overrideSource,component:props.data.id,storageComponent:props.data.scriptStorageId||props.data.id,runId:run,preview:!!props.preview,initialStorage:{},readFile:params=>readPluginFile(packageKey,params?.path,params?.mode),send:value=>{if(run===currentRun)target?.postMessage({run:currentRun,...value},'*');},onDetail:changeView,onStaticCard:declareStatic,onNotify:showNotify,onPage:params=>{const action=params?.action;if(action==='open'||action==='set'){openPage(params.route||'');return;}throw Error('页面操作无效');},onRoute:params=>{const action=params?.action;if(action==='get')return '';if(action==='set'){openPage(params.route||'');return;}throw Error('页面路由操作无效');},onMedia:params=>currentMedia.handle(params),onBackground:params=>props.preview?Promise.reject(Error('预览不支持后台运行')):cardBackground?cardBackground.handleService(params):Promise.reject(Error('当前环境不支持后台运行')),onError:reason=>{if(run===currentRun){error.value=String(reason?.message||reason);debugEvent({type:'error',message:error.value});}}});
   // 元数据和实例数据都可能被 Vue 包装为代理，跨窗口前统一复制为普通 JSON。
   // 先提交 iframe 的稳定尺寸，再启动沙箱，避免首次执行时读到旧卡片视口。
   const initialLayout=layout();frameLayout.value=initialLayout;await nextTick();
   if(run!==currentRun||destroying||stopping||restarting||!running.value)return;
   post({type:'xtab-script:init',code,metadata:jsonValue(metadata.value),layout:initialLayout,preview:!!props.preview,debug:!!props.debug||!!debugSink,legacyBuiltin,initialData:jsonValue({})});
   // 启动上报可能早于宿主监听或晚于测量；初始化后补一次视口测量，识别沙箱视口被压缩的模拟环境。
   const measureTarget=target;
   setTimeout(()=>{if(run===currentRun&&!destroying)try{measureTarget?.postMessage({type:'xtab-script:measure'},'*');}catch{}},80);
  }catch(reason){if(run===currentRun&&!destroying){error.value=String(reason?.message||reason);debugEvent({type:'error',message:error.value,stack:reason?.stack});}}finally{if(initializing===currentRun)initializing=false;}
 }
 function receive(event){
  const data=event?.data;if(!data||typeof data!=='object')return;
  // 沙箱启动/测量上报真实视口：只在首次收到时计算放大比例，避免补偿后再次上报把比例乘回去。
  if(data.type==='xtab-script:boot'||data.type==='xtab-script:metrics'){
   const width=Number(data.value?.width);
   if(event.source===frame.value?.contentWindow){
    // 卡片坐标系默认是宿主视口；实测沙箱视口被压缩时改用卡片局部坐标系，避免整屏画布只绘制左上角。
    if(!bootSeen&&width>0){
     const target=compactLayout.value?(anchor.value?.getBoundingClientRect?.().width||window.innerWidth):window.innerWidth;
     if(target>width*1.02){frameRatio.value=target/width;if(!props.preview){detectedCompact.value=true;compactLayout.value=true;}}
    }
    if(width>0)bootSeen=true;
    return;
   }
   if(event.source===detailFrameNode()?.contentWindow){
    // 详情坐标系是弹窗正文大小；测量时 iframe 仍按 100% 布局，可直接取当前宽度。
    const rect=detailFrameNode()?.getBoundingClientRect?.();
    if(!detailBootSeen&&width>0&&rect?.width>width*1.02)detailFrameRatio.value=rect.width/width;
    if(width>0)detailBootSeen=true;
    return;
   }
   return;
  }
  // 沙箱存活回执：只解除对应的探测，不进入后续脚本消息处理。
  if(data.type==='xtab-script:pong'&&typeof data.token==='string'){pings.get(data.token)?.();return;}
  // 详情实例只处理自己的服务与轮询，不改变卡片实例状态或桌面交互。
  if(detailActive.value&&detailRun&&scriptMessage(event,detailFrameNode()?.contentWindow,detailRun)){
   const {type,value}=data;
   if(type==='xtab-script:detailCloseGuard'){detailCloseGuard=value?.enabled===true;return;}
   if(type==='xtab-script:detailCloseResult'){if(value?.token===detailClosePending?.token)detailClosePending?.finish(!value.error,value.error);return;}
   if(type==='xtab-script:service'){
    const currentHost=detailHost,currentRun=detailRun,id=value?.id;if(typeof id!=='string'||!currentHost)return;
    Promise.resolve().then(()=>currentHost.handle(id,value.service,value.params)).then(result=>{if(detailActive.value&&detailRun===currentRun)detailPost({type:'xtab-script:serviceResult',id,value:result});},reason=>{if(detailActive.value&&detailRun===currentRun)detailPost({type:'xtab-script:serviceResult',id,error:String(reason?.message||reason),errorName:reason?.name});});return;
   }
   if(type==='xtab-script:cancel'){detailHost?.cancel(value?.id);return;}
   if(type==='xtab-script:pollResult'){try{detailHost?.result(value);}catch{}return;}
   if(type==='xtab-script:ready'){detailReady.value=true;detailBootFinish?.();debugEvent({type:'ready'});return;}
   if(type==='xtab-script:viewPainted'){detailLoading.value=false;clearTimeout(detailLoadingTimer);detailLoadingTimer=0;syncExternalDetail();return;}
   if(type==='xtab-script:error'){detailBootFinish?.();detailReady.value=false;detailError.value=String(value||'脚本运行失败');detailLoading.value=false;syncExternalDetail();return;}
   if(type==='xtab-script:escape'){if(detail.value.closeOnEsc===true)requestDetailClose();return;}
   if(type==='xtab-script:pointerdown'){document.dispatchEvent(new Event('xtab:widget-pointerdown'));return;}
   if(type==='xtab-script:open'){try{if(!props.preview){const target=value&&typeof value==='object'?value:{url:value,newTab:true};const url=websiteUrl(target.url);if(target.newTab===false)window.location.assign(url);else window.open(url,'_blank','noopener,noreferrer');}}catch(reason){detailError.value=reason.message;syncExternalDetail();}return;}
   // 聚合搜索：每个搜索引擎一列，按 newTab 决定新标签页或替换当前标签页。
   if(type==='xtab-script:aggregate'){try{if(!props.preview){const target=value&&typeof value==='object'?value:{};const url=aggregateSearchUrl(target.query,target.engines);if(target.newTab===false)window.location.assign(url);else window.open(url,'_blank','noopener,noreferrer');}}catch(reason){detailError.value=reason.message;syncExternalDetail();}return;}
   if(type==='xtab-script:debug'){debugEvent({type:'log',level:value?.level,args:value?.args,stack:value?.stack});return;}
   if(type==='xtab-script:pageMessage'){try{detailPageChannel?.post(value?.data);}catch(reason){detailError.value=reason.message;}return;}
   return;
  }
  if(!scriptMessage(event,activeWindow||frame.value?.contentWindow,run))return;const {type,value}=data;
  if(type==='xtab-script:disposed'){disposedReply?.();return;}
  if(type==='xtab-script:debug'){debugEvent({type:'log',level:value?.level,args:value?.args,stack:value?.stack});return;}
  if(type==='xtab-script:pageMessage'){try{cardPageChannel?.post(value?.data);}catch(reason){error.value=reason.message;debugEvent({type:'error',message:error.value});}return;}
  if(type==='xtab-script:ready'){cardReady.value=true;bootFinish?.();scheduleCover();debugEvent({type:'ready'});return;}
  // 新实例真正绘制后交还交互；首屏封面的采集另走空闲队列。
  if(type==='xtab-script:viewPainted'){cardPainted.value=true;scheduleCover();return;}
  // 组件内部无法继续滚动时，把滚轮/触屏增量交给桌面滚动和分组切换。
  if(type==='xtab-script:gesture'){
   if(!props.preview&&!props.debug&&view.value==='card'&&typeof window.dispatchEvent==='function'&&typeof CustomEvent==='function'){
    const kind=value?.kind==='pan'?'pan':'wheel',phase=value?.phase==='start'||value?.phase==='end'?value.phase:'move',deltaY=Number(value?.deltaY);
    if(kind==='pan'||Number.isFinite(deltaY))window.dispatchEvent(new CustomEvent('xtab:desktop-gesture',{detail:{kind,phase,deltaY:Number.isFinite(deltaY)?deltaY:0}}));
   }
   return;
  }
  if(type==='xtab-script:staticCapture'){if(value?.token===capturePending?.token)capturePending.finish(value);return;}
  if(type==='xtab-script:surfaces'){if(props.preview||stopping||restarting||destroying||!Array.isArray(value)||value.length>32||value.some(rect=>!rect||!['x','y','width','height'].every(key=>Number.isFinite(rect[key]))||rect.width<=0||rect.height<=0||rect.width>Math.min(360,Math.max(0,window.innerWidth-32)))||value.reduce((sum,rect)=>sum+rect.width*rect.height,0)>window.innerWidth*window.innerHeight*.4)return;surfaces.value=value.map(({x,y,width,height})=>({x,y,width,height}));const current=run;void nextTick().then(()=>{if(current===run)syncSurfaces();});return;}
  if(type==='xtab-script:card'){if(!stopping&&!restarting&&!destroying)applyCard(value);return;}
  if(type==='xtab-script:service'){
   const current=run,currentHost=host,id=value?.id;if(typeof id!=='string'||!currentHost)return;
   Promise.resolve().then(()=>currentHost.handle(id,value.service,value.params)).then(result=>{if(current===run)post({type:'xtab-script:serviceResult',id,value:result});},reason=>{if(current===run)post({type:'xtab-script:serviceResult',id,error:String(reason?.message||reason),errorName:reason?.name});});return;
  }
  if(type==='xtab-script:cancel'){host?.cancel(value?.id);return;}
  if(type==='xtab-script:pollResult'){try{host?.result(value);}catch(reason){error.value=reason.message;}return;}
  if(type==='xtab-script:error'){bootFinish?.();finishRefresh();error.value=String(value||'脚本运行失败');debugEvent({type:'error',message:error.value});return;}
  if(type==='xtab-script:escape'){void changeView('card').catch(reason=>error.value=reason.message);return;}
  // 组件 iframe 内的按下不会冒泡到宿主，转发为外层事件供菜单等浮层失去焦点即关闭。
  if(type==='xtab-script:pointerdown'){document.dispatchEvent(new Event('xtab:widget-pointerdown'));return;}
  // 打开网页：默认新标签页；脚本传 newTab:false 时改为替换当前标签页。
  if(type==='xtab-script:open'){try{if(!props.preview){const target=value&&typeof value==='object'?value:{url:value,newTab:true};const url=websiteUrl(target.url);if(target.newTab===false)window.location.assign(url);else window.open(url,'_blank','noopener,noreferrer');}}catch(reason){error.value=reason.message;}return;}
  // 聚合搜索：每个搜索引擎一列，按 newTab 决定新标签页或替换当前标签页。
  if(type==='xtab-script:aggregate'){try{if(!props.preview){const target=value&&typeof value==='object'?value:{};const url=aggregateSearchUrl(target.query,target.engines);if(target.newTab===false)window.location.assign(url);else window.open(url,'_blank','noopener,noreferrer');}}catch(reason){error.value=reason.message;}return;}
  if(type==='xtab-script:context'&&!props.preview&&view.value==='card'&&Number.isFinite(value?.x)&&Number.isFinite(value?.y)){
   const rect=frame.value.getBoundingClientRect();anchor.value.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:rect.left+Math.max(0,Math.min(rect.width,value.x)),clientY:rect.top+Math.max(0,Math.min(rect.height,value.y))}));
  }
 }
 // 桌面卡片登记调试控制：调试会话可推送临时源码、读取错误并切换详情。
 if(!props.preview)unregisterCard=registerDesktopCard({
  id:props.data.id,
  pluginId:()=>props.data.config.pluginId||'',
  name:()=>metadata.value.name||props.data.name||'',
  status,
  runDebug:(code,sink)=>{overrideSource=String(code||'');debugSink=typeof sink==='function'?sink:null;return restart();},
  stopDebug:()=>{overrideSource='';debugSink=null;return restart();},
  changeView,updateDetail,
 });
 // 布局变化只发消息，不重启编辑器或清空正在编辑的内容；网格缩放也会改变卡片实际尺寸。
 watch([()=>props.data.size,()=>theme?.value,()=>widgetGrid?.value?.cell,()=>widgetGrid?.value?.gap,()=>widgetGrid?.value?.rowGap,()=>widgetGrid?.value?.columns],()=>void nextTick().then(syncSurfaces));
 watch([()=>props.data.size,()=>theme?.value],()=>{if(staticRecord.value)invalidateStatic();});
 watch(anchor,()=>void nextTick().then(validateStaticLayout));
 watch(frameLayout,validateStaticLayout);
 // 图片封面仍需运行组件；后台标签或屏外卡片重新可见时不能被封面阻止启动。
 watch(()=>props.visible,value=>{if(value!==false){if(!cardMounted.value&&(!staticRecord.value||staticRecord.value.mode==='cover'))void wakeCard('startup');scheduleStaticWake();}});
 watch(anchor,value=>{intersectionObserver?.disconnect();if(value&&typeof IntersectionObserver==='function'){intersectionObserver=new IntersectionObserver(entries=>{intersecting=entries.some(entry=>entry.isIntersecting);if(intersecting){if(!cardMounted.value&&(!staticRecord.value||staticRecord.value.mode==='cover'))void wakeCard('startup');scheduleStaticWake();}});intersectionObserver.observe(value);}observer?.disconnect();if(value&&typeof ResizeObserver==='function'){observer=new ResizeObserver(syncSurfaces);observer.observe(value);}});
 // 检测到沙箱视口缩放后改用卡片局部坐标：同步重发布局并让 iframe 按卡片尺寸重建画布。
 watch(compactLayout,()=>{lastLayout='';void nextTick().then(syncSurfaces);});
 const resizeSurfaces=()=>{refreshCompact();syncSurfaces();};
 window.addEventListener('resize',resizeSurfaces);window.addEventListener('scroll',syncSurfaces,true);
 // 渲染模型会被桌面重建；分别比较字段值，时钟更新或草稿编辑不得重启云组件脚本。
 watch([()=>props.source,()=>props.data.config.scriptEnabled,()=>props.data.config.pluginId,()=>props.data.config.scriptUid,()=>props.data.config.pluginVersion,()=>props.data.config.pluginPackage,()=>snapshotOwner?.value],()=>{webLocked.value=false;restart()});window.addEventListener('message',receive);
 // 本机草稿保存后单独通知桌面卡片重新读取草稿库源码，不把源码写进配置。
 const draftChanged=event=>{const id=event?.detail?.id;if(id&&props.data.config.pluginId&&/^[A-Za-z0-9_-]{1,40}$/.test(String(props.data.config.pluginId))&&!String(props.data.config.pluginId).startsWith('local-')&&props.data.config.localDraft!==true&&props.data.config.scriptShared!==true)return;if(!id||String(id)===String(props.data.config.scriptUid||props.data.config.pluginId||'')){try{cache.clearWhere(key=>{try{const parts=JSON.parse(key);return parts[0]===owner()&&parts[1]===String(props.data.id)}catch{return false}});}catch{}webLocked.value=false;restart();}};
 window.addEventListener('xtab:local-draft-changed',draftChanged);
 window.addEventListener('xtab:dispose-scripts',stopForImport);
 const configChanged=()=>refreshConfig(false);window.addEventListener('xtab:component-state-changed',configChanged);
 const visibilityChanged=()=>{if(!document.hidden){if(!cardMounted.value&&(!staticRecord.value||staticRecord.value.mode==='cover'))void wakeCard('startup');scheduleStaticWake();}};globalThis.document?.addEventListener?.('visibilitychange',visibilityChanged);
 window.addEventListener('xtab:plugin-package-ready',packageReady);window.addEventListener('online',packageOnline);
 unmounted(()=>{destroying=true;intersectionObserver?.disconnect();globalThis.document?.removeEventListener?.('visibilitychange',visibilityChanged);configSerial++;cache.release(staticKey,staticRevision);cardWakeScheduler.remove(wakeKey);window.removeEventListener('xtab:component-state-changed',configChanged);clearTimeout(staticTimer);capturePending?.finish({error:'组件已卸载'});life?.invalidate();clearPackageRetry();window.removeEventListener('xtab:plugin-package-ready',packageReady);window.removeEventListener('online',packageOnline);observer?.disconnect();window.removeEventListener('resize',resizeSurfaces);window.removeEventListener('scroll',syncSurfaces,true);globalThis.document?.removeEventListener?.('pointerdown',onOutsidePointer,true);clearTimeout(outsideTimer);unregisterCard?.();window.removeEventListener('xtab:dispose-scripts',stopForImport);window.removeEventListener('xtab:local-draft-changed',draftChanged);if(dialog.value?.open)dialog.value.close();if(detailDialog.value?.open)detailDialog.value.close();void stop().finally(()=>window.removeEventListener('message',receive));});
 // 卡片 iframe 默认保持整屏视口与固定偏移；沙箱视口被压缩时改为卡片局部画布。
 function cardFrameStyle(){
  if(props.preview)return undefined;
  // 沙箱实测内部视口小于宿主视口时按比例放大画布，让卡片的坐标系与宿主一致。
  const ratio=frameRatio.value>1?frameRatio.value:1;
  const viewport=frameLayout.value?.viewport||{width:window.innerWidth,height:window.innerHeight};
  const bounds=frameLayout.value?.cardBounds;
  if(compactLayout.value){
   // 局部坐标系：iframe 左上角对齐卡片，画布仍按实测比例放大，内容按卡片真实尺寸绘制。
   const width=bounds?.width||anchor.value?.getBoundingClientRect?.().width||viewport.width,
    height=bounds?.height||anchor.value?.getBoundingClientRect?.().height||viewport.height;
   return{position:'absolute',left:0,top:0,width:width*ratio+'px',height:height*ratio+'px',maxWidth:'none',maxHeight:'none',flex:'none'};
  }
  if(!bounds||!frameLayout.value?.stableViewport)return{position:'absolute',left:0,top:0,width:viewport.width*ratio+'px',height:viewport.height*ratio+'px',maxWidth:'none',maxHeight:'none',flex:'none'};
  return{position:'absolute',left:(surfaceActive.value?0:-bounds.x)+'px',top:(surfaceActive.value?0:-bounds.y)+'px',width:viewport.width*ratio+'px',height:viewport.height*ratio+'px',maxWidth:'none',maxHeight:'none',flex:'none'};
 }
 // 详情样式只接受有限 CSS 变量，颜色值已在 setDetailOptions 校验。
 function detailDialogStyle(){
  const o=detail.value,style={'--script-detail-width':detailLength(o.width,'vw'),'--script-detail-height':detailLength(o.height,'dvh'),'--script-frame-ratio':String(detailFrameRatio.value>1?detailFrameRatio.value:1)};
  if(o.radius!==undefined)style['--script-detail-radius']=o.radius+'px';
  if(o.background)style['--script-detail-bg']=o.background;
  if(o.color)style['--script-detail-color']=o.color;
  if(o.maskColor)style['--script-detail-mask']=o.maskColor;
  if(o.padding!==undefined)style['--script-detail-padding']=o.padding+'px';
  if(o.minWidth!==undefined)style['--script-detail-min-width']=o.minWidth+'px';
  if(o.minHeight!==undefined)style['--script-detail-min-height']=o.minHeight+'px';
  if(o.maxWidth!==undefined)style['--script-detail-max-width']=o.maxWidth+'px';
  if(o.maxHeight!==undefined)style['--script-detail-max-height']=o.maxHeight+'px';
  if(o.offset!==undefined)style['--script-detail-offset']=o.offset+'px';
  if(detailDrag.value.x||detailDrag.value.y){style['--script-detail-x']=detailDrag.value.x+'px';style['--script-detail-y']=detailDrag.value.y+'px';}
  return style;
 }
 function detailDialogClass(){
  const o=detail.value,ownHeader=o.header===true&&!ownDetailHeader.value;
  return ['xtab-script-surface','is-detail',fullscreen.value?'is-fullscreen':'',detailResizing.value?'is-resizing':'',detailDragging.value?'is-dragging':'',
   o.draggable!==false&&!ownDetailHeader.value&&!fullscreen.value&&(ownHeader||hasDragRegion(o))?'is-draggable':'',o.mask===false?'mask-hidden':'',o.maskBlur===false?'mask-no-blur':'',
   o.align==='top'?'align-top':o.align==='bottom'?'align-bottom':'',o.border===true?'has-border':'',o.shadow===false?'no-shadow':'',o.animation===false||restoredDetailBounds.value?'no-animation':'',
   detailFrameRatio.value>1?'is-frame-ratio':'',
   ownHeader?'':'has-custom-header',o.frame?'has-legacy-frame':''];
 }
 // 独立页按钮：把当前组件放到新标签页，保留卡片与详情。
 function pageIcon(){
  return h('svg',{viewBox:'0 0 16 16',width:16,height:16,'aria-hidden':'true',fill:'none',stroke:'currentColor','stroke-width':1.6,'stroke-linecap':'round','stroke-linejoin':'round'},[
   h('path',{d:'M9 2h5v5M14 2 7.5 8.5M12 9.5V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3.5'}),
  ]);
 }
 // 详情全屏按钮的四角图标；展开和收起共用同一套路径。
 function fullscreenIcon(){
  return h('svg',{viewBox:'0 0 16 16',width:16,height:16,'aria-hidden':'true',fill:'none',stroke:'currentColor','stroke-width':1.6,'stroke-linecap':'round','stroke-linejoin':'round'},[
   h('path',{d:fullscreen.value?'M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4':'M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4'}),
  ]);
 }
 // 队列名额直到初始化 ready 归还，错误/销毁也必须归还。
 function queueDetail(mount){
  const current=detailRun;detailAbort=new AbortController();
  clearTimeout(detailLoadingTimer);detailLoadingTimer=setTimeout(()=>{if(detailRun===current&&detailLoading.value){detailError.value='初始化超时，请关闭后重试';detailLoading.value=false;detailAbort?.abort();detailBootFinish?.();detailMounted.value=false;detailHost?.stop();detailHost=null;releaseDetailPackage?.();releaseDetailPackage=null;detailRun='';if(externalDetail)externalDetail.frame.src='about:blank';syncExternalDetail();}},15000);
  void cardActivationQueue.enqueue({key:wakeKey+':detail:'+current,priority:100,signal:detailAbort.signal,run:signal=>new Promise(resolve=>{if(signal.aborted||detailRun!==current){resolve();return;}detailBootFinish=()=>{detailBootFinish=null;resolve();};signal.addEventListener('abort',()=>detailBootFinish?.(),{once:true});if(mount)mount();else detailMounted.value=true;})}).catch(()=>{});
 }
 async function sleepCard(){
  cancelCover();cardPainted.value=false;clearTimeout(staticTimer);capturePending?.finish({error:'卡片停止'});bootFinish?.();
  const target=activeWindow||frame.value?.contentWindow,current=run;
  // 原同步 dispose 钩子 best-effort，不允许依赖它补做异步保存。
  if(target)try{target.postMessage({type:'xtab-script:dispose',run:current},'*');}catch{}
  host?.stop();host=null;cardBackground?.dispose();cardBackground=null;cardPageChannel?.dispose();cardPageChannel=null;cardMedia?.destroy();cardMedia=null;
  clearSurfaces();clearCard();releasePackage?.();releasePackage=null;activeInit=null;activePackageKey='';activeWindow=null;cardReady.value=false;cardMounted.value=false;running.value=false;run=crypto.randomUUID();frame.value=undefined;
  await nextTick();finishRefresh();
 }
 // 卡片休眠与首屏封面共用安全采集，取消仅影响当前请求。
 function captureCard(descriptor,signal){if(signal.aborted)return Promise.reject(Error('静态采集已取消'));if(capturePending)return Promise.reject(Error('静态采集进行中'));const current=layout();const entry={width:current.width||300,height:current.height||140,theme:snapshotTheme(),tree:{tag:'div',style:{display:'flex','flex-direction':'column','align-items':'center','justify-content':'center',width:'100%',height:'100%',gap:'8px'},children:[...(descriptor.icon?[{tag:'img',attrs:{src:descriptor.icon},style:{width:'48px',height:'48px'}}]:[]),descriptor.title]}};return new Promise((resolve,reject)=>{const token=crypto.randomUUID(),timer=setTimeout(()=>finish({error:'静态采集超时'}),4000);const abort=()=>finish({error:'静态采集已取消'});function finish(value){clearTimeout(timer);signal.removeEventListener('abort',abort);if(capturePending?.token===token)capturePending=null;value.error?reject(Object.assign(Error(value.error),{retryable:value.retryable===true})):resolve(descriptor.mode==='entry'&&value.safe===true?entry:value.card);}capturePending={token,finish};signal.addEventListener('abort',abort,{once:true});post({type:'xtab-script:staticCapture',token,mode:descriptor.mode});});}
 life=createCardLifecycle({key:wakeKey,queue:cardActivationQueue,adapter:{
  startCard:signal=>new Promise(resolve=>{if(destroying||signal.aborted||detailActive.value||props.visible===false||!props.preview&&(globalThis.document?.hidden||!intersecting)){finishRefresh();resolve();return;}declaredStatic=false;pendingStaticDescriptor=null;cardPainted.value=false;running.value=true;cardMounted.value=true;let timeout;const finish=()=>{clearTimeout(timeout);signal.removeEventListener('abort',finish);bootFinish=null;resolve();};bootFinish=finish;signal.addEventListener('abort',finish,{once:true});timeout=setTimeout(()=>{error.value='卡片初始化超时，请重新加载组件';void sleepCard();},15000);}),
  waitForIdle:async()=>{await host?.waitForIdle();},canSleep:()=>!destroying&&!detailActive.value&&!props.debug&&!debugSink&&!overrideSource&&!error.value&&!!host?.canSleep(),
  capture:captureCard,
  commit:(value,descriptor)=>{const card=snapshotStaticCard(value),current=layout();if(!card||card.theme!==snapshotTheme()||current.width&&Math.abs(current.width-card.width)>1||current.height&&Math.abs(current.height-card.height)>1)return false;const schedule=host?.getWakeSchedule?.(),times=[descriptor.nextRefreshAt,schedule?.nextRunAt].filter(Number.isFinite),record={card,...(descriptor.tabs?{tabs:descriptor.tabs}:{}),action:descriptor.action,refreshOnDetailClose:descriptor.mode==='ready',nextRefreshAt:times.length?Math.min(...times):null};if(!cache.write(staticKey,record,staticRevision))return false;presentStatic(record);scheduleStaticWake();return true;},stopCard:sleepCard
 }});
 onMounted(()=>{primeStatic();refreshConfig(true);});
 return ()=>{
  // 网页版只读说明：不创建沙箱 iframe，拖动与右键菜单仍由桌面层处理。
  if(webLocked.value)return h('section',{ref:anchor,class:'xtab-script-widget is-web-locked','aria-label':'仅扩展可用的网页组件',onContextmenu:event=>event.preventDefault(),onClick:event=>event.stopPropagation()},[
   !props.preview?h(WidgetMoveHandle,{anchor:()=>anchor.value,hovered:hovered.value}):null,
   h('div',{class:'xtab-ext-lock',role:'note'},[
    h('strong',null,'请在扩展新标签页使用'),
    h('p',null,'已安装？打开新标签页。'),
    h('button',{class:'xtab-ext-lock-action',type:'button',onClick:event=>{event.stopPropagation();openExtension();}},'使用指引'),
   ]),
  ]);
  // 子节点保持固定槽位与固定 key：详情开关与暂停只改属性，Vue 不会移动卡片弹层，iframe 也就不会被重建重载。
  const node=h('section',{ref:anchor,class:['xtab-script-widget',props.preview?'is-preview':''],onMouseenter:()=>hovered.value=true,onMouseleave:()=>hovered.value=false,onClick:event=>event.stopPropagation()},[
  !props.preview?h(WidgetMoveHandle,{key:'handle',anchor:()=>anchor.value,hovered:hovered.value}):null,
  // 卡片弹窗永远是卡片视图，不随详情切换尺寸或层级。
  h('div',{key:'surface',ref:surface,popover:'manual',class:'xtab-script-popover',style:{visibility:running.value||staticRecord.value||error.value?undefined:'hidden'}},!running.value&&!staticRecord.value&&!error.value?[]:[h('dialog',{ref:dialog,open:true,class:['xtab-script-surface',surfaceActive.value?'has-surfaces':''],style:{'--script-surfaces-clip':clip.value||undefined},'aria-label':metadata.value.name,onContextmenu:event=>event.preventDefault()},[
   // 无 allow-same-origin 的沙箱使用不透明来源，设备权限默认禁用；重复声明 none 会触发 Chromium 潜在违规告警。
   cardMounted.value?h('iframe',{key:revision.value,ref:frame,inert:!props.preview&&!props.debug&&!debugSink&&!overrideSource?true:undefined,tabindex:!props.preview&&!props.debug&&!debugSink&&!overrideSource?-1:undefined,style:{...cardFrameStyle(),opacity:staticRecord.value||!cardPainted.value?0:undefined,pointerEvents:staticRecord.value||!cardPainted.value||!props.preview&&!props.debug&&!debugSink&&!overrideSource?'none':undefined},src:SANDBOX_PAGE_URL,sandbox:'allow-scripts',referrerpolicy:'no-referrer',title:metadata.value.name,onLoad:initialize}):null,
   staticRecord.value?h('div',{key:'static',ref:bindStatic,class:'xtab-static-card',role:staticRecord.value.mode==='cover'?'img':staticRecord.value.tabs?'group':'button',tabindex:staticRecord.value.mode==='cover'||staticRecord.value.tabs?undefined:0,'aria-label':props.data.name||metadata.value.name,onPointerdown:event=>{staticPointer={x:event.clientX,y:event.clientY};},onClick:staticAction,onKeydown:staticAction}):null,
   !props.preview&&!props.debug&&!debugSink&&!overrideSource&&!staticRecord.value&&!error.value?h('button',{class:'xtab-card-open',type:'button','aria-label':'打开'+(props.data.name||metadata.value.name),onClick:staticAction}):null,
   // 没有历史卡片的首次打开保留名称，避免排队或下载时出现空白。
   !staticRecord.value&&!cardPainted.value&&!error.value?h('div',{class:'xtab-card-initial',role:'status','aria-busy':'true'},[h('strong',null,props.data.name||metadata.value.name),h('span',null,'正在加载…')]):null,
   error.value?h('div',{class:'xtab-script-error',role:'alert'},[h('strong',null,'脚本运行出错'),h('span',null,error.value),h('button',{type:'button',onClick:()=>error.value=''},'关闭提示')]):null,
  ])]),
  // 详情弹窗使用独立实例与 iframe：打开时创建，关闭即销毁，卡片实例完全不参与。
  h('dialog',{key:'detail',ref:detailDialog,class:detailDialogClass(),style:detailDialogStyle(),'aria-label':metadata.value.name,
   onContextmenu:event=>event.preventDefault(),
   onCancel:event=>{event.preventDefault();if(detail.value.closeOnEsc===true)requestDetailClose();},
   onClick:event=>{const element=detailDialog.value;if(!element)return;const rect=element.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom){if(detail.value.closeOnBackdrop===true)requestDetailClose();}}},[
   h('header',{class:'xtab-script-detail-header',style:{display:detail.value.header===true&&!ownDetailHeader.value?'flex':'none'},onPointerdown:startDetailDrag,onPointermove:moveDetailDrag,onPointerup:endDetailDrag,onPointercancel:endDetailDrag,onLostpointercapture:endDetailDrag},[h('strong',null,detail.value.title||metadata.value.name),h('div',{class:'xtab-script-detail-actions'},[
    detail.value.showOpenPage!==false?h('button',{class:'xtab-script-detail-open',type:'button','aria-label':'在标签页打开',title:'在标签页打开',onClick:()=>openPage('')},[pageIcon()]):null,
    detail.value.showFullscreen!==false?h('button',{class:'xtab-script-detail-full',type:'button','aria-label':fullscreen.value?'退出全屏':'全屏','aria-pressed':fullscreen.value?'true':'false',title:fullscreen.value?'退出全屏':'全屏',onClick:()=>setDetailFullscreen(!fullscreen.value)},[fullscreenIcon()]):null,
    detail.value.showClose!==false?h('button',{'data-close-detail':'','type':'button','aria-label':'关闭详情',onClick:requestDetailClose},'×'):null,
   ])]),
   h('div',{class:'xtab-script-detail-body'},[
    detailActive.value&&detailMounted.value?h('iframe',{key:'detail-'+detailRevision.value,ref:detailFrame,src:SANDBOX_PAGE_URL,sandbox:'allow-scripts',referrerpolicy:'no-referrer',title:metadata.value.name,onLoad:initializeDetail}):null,
    detailLoading.value?h('div',{class:'xtab-script-detail-loading',role:'status','aria-live':'polite'},[h('span',null,'正在加载 '+(metadata.value.name||'组件'))]):null,
   ]),
   detail.value.header!==true&&detail.value.draggable!==false&&hasDragRegion(detail.value)
    ?detailDragRegionStyles().map((style,i)=>h('div',{key:'dragzone-'+i,class:'xtab-script-detail-dragzone',style,onPointerdown:startDetailDrag,onPointermove:moveDetailDrag,onPointerup:endDetailDrag,onPointercancel:endDetailDrag,onLostpointercapture:endDetailDrag}))
    :null,
   detailError.value?h('div',{class:'xtab-script-error',role:'alert'},[h('strong',null,'脚本运行出错'),h('span',null,detailError.value),h('button',{type:'button',onClick:()=>detailError.value=''},'关闭提示')]):null,
   detailCloseError.value?h('div',{class:'xtab-script-error',role:'alert'},[h('strong',null,'尚未关闭'),h('span',null,detailCloseError.value),h('button',{type:'button',disabled:detailClosing.value,onClick:requestDetailClose},'重试同步并关闭'),h('button',{type:'button',onClick:()=>detailCloseError.value=''},'返回修改')]):null,
   canResizeDetail()?h('button',{class:'xtab-script-detail-resize',type:'button','aria-label':'调整窗口尺寸',title:'拖拽调整尺寸；方向键微调，Shift 加速',onPointerdown:startDetailResize,onPointermove:moveDetailResize,onPointerup:endDetailResize,onPointercancel:endDetailResize,onLostpointercapture:endDetailResize,onKeydown:resizeDetailKey,onClick:event=>{event.preventDefault();event.stopPropagation();}}):null,
  ]),
  h('div',{key:'paused',class:'xtab-script-paused',style:{display:running.value||staticRecord.value?'none':undefined}},'脚本已暂停'),
  notifications.value.length?h('div',{key:'notify',class:'xtab-script-notify-stack',role:'region','aria-label':'组件提醒'},notifications.value.map(item=>h('div',{key:item.id,class:'xtab-script-notify',role:'alert'},[
   h('div',{class:'xtab-script-notify-text'},[h('strong',null,item.title),item.body?h('p',null,item.body):null]),
   h('button',{type:'button',class:'xtab-script-notify-ack',onClick:()=>acknowledgeNotify(item.id)},item.ackText),
  ]))):null,
 ]);
 // Vue 透传属性会克隆 transition；每次克隆都保留同一宿主的清理等待。
 function leaveHooks(){return{persisted:false,beforeEnter(){},enter(){},leave:(_element,remove)=>{void stop().finally(remove);},clone:leaveHooks};}
 node.transition=leaveHooks();return node;};
}};
