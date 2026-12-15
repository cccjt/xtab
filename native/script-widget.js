// 正式桌面与商城共用当前 Vue，避免混用旧归档运行时导致生命周期失效。
import {h,ref,watch,inject,onBeforeUnmount as unmounted,nextTick} from 'vue';
import {jsonValue,scriptMessage,scriptPageCapable,scriptSource,scriptMetadata,websiteUrl} from './script-model.js';
import {pageUrl} from './script-share.js';
import {createScriptHost} from './script-host.js';
import {BUILTINS,LEGACY_BUILTINS} from './builtin-scripts.js';
import {registerDesktopCard} from './script-desktop-debug.js';
import WidgetMoveHandle from './widget-move-handle.js';
import {resolvePluginSource,readPluginFile} from './plugin-package-store.js';
import {notesClipPath} from './notes-surfaces.js';
import {registerCardMenu,updateCardMenu,unregisterCardMenu,clearCardMenu} from './script-card-menu.js';

// 网页版没有扩展注入能力，带匹配规则的组件只显示说明，不启动沙箱。
const EXTENSION_INSTALL_URL='https://xtab.ycwlsoft.com/site/';
const IS_EXTENSION=!!globalThis.chrome?.runtime?.id;
function openExtension(){if(typeof window.open==='function')window.open(EXTENSION_INSTALL_URL,'_blank','noopener,noreferrer');}
/** 内置天气插件自带详情标题与关闭按钮；旧版源码未传 header:false 时也隐藏宿主白底标题栏。 */
function weatherOwnHeader(source){
 const text=typeof source==='string'?source:'';
 return /^\/\/[ \t]*@name[ \t]+天气[ \t]*(?:\r?\n|$)/m.test(text)&&(/^\/\/[ \t]*@author[ \t]+云创未来[ \t]*(?:\r?\n|$)/m.test(text)||text.includes('原版天气卡片与详情'))&&text.includes('wx-detail')&&text.includes('weather-icon');
}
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
export default {props:{data:Object,preview:Boolean,debug:Boolean,onDebug:Function},setup(props,context){
 const expose=context?.expose;
 const theme=inject('xtab-widget-theme',null),detail=ref({}),surfaces=ref([]),surfaceActive=ref(false),clip=ref(''),frameLayout=ref(null);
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
 const layout=()=>{const value={size:props.data.size||'2x2',theme:theme?.value==='dark'?'dark':'light'},rect=anchor.value?.getBoundingClientRect?.();if(rect){const shift=panelShift(anchor.value);value.cardBounds={x:rect.left-shift.x,y:rect.top-shift.y,width:rect.width,height:rect.height};value.viewport={width:window.innerWidth,height:window.innerHeight};const now=Date.now();if(now-radiusAt>500){radiusAt=now;const radius=parseFloat(globalThis.getComputedStyle?.(anchor.value)?.borderRadius);radiusCache=Number.isFinite(radius)?radius:NaN;}if(Number.isFinite(radiusCache))value.cardRadius=radiusCache;}if(!props.preview&&rect)value.stableViewport=true;if(canFloat())value.floating=true;return value;};
 // 详情仅接受有限的尺寸和标题选项，脚本不能注入宿主 CSS。
 function setDetailOptions(value){const next={};for(const [key,min,max]of [['width',240,1920],['height',160,1440],['radius',0,40]])if(typeof value?.[key]==='number'&&Number.isFinite(value[key]))next[key]=Math.max(min,Math.min(max,value[key]));if(typeof value?.header==='boolean')next.header=value.header;if(typeof value?.frame==='boolean')next.frame=value.frame;detail.value=next;}
 const anchor=ref(),hovered=ref(false),frame=ref(),dialog=ref(),surface=ref(),revision=ref(0),error=ref(''),view=ref('card'),fullscreen=ref(false),metadata=ref({name:'脚本组件'}),running=ref(props.data.config.scriptEnabled!==false),webLocked=ref(false),ownDetailHeader=ref(false);
 // 详情是独立沙箱实例：卡片 iframe 从不切换视图，关闭详情只销毁弹窗实例，卡片不会重载或闪白。
 const detailDialog=ref(),detailFrame=ref(),detailRevision=ref(0),detailActive=ref(false),detailError=ref(''),detailLoading=ref(false);
 /** 网页版只拦截带匹配规则的组件；预览与扩展内始终正常运行。 */
 function syncWebLocked(){webLocked.value=!props.preview&&!IS_EXTENSION&&scriptPageCapable(props.data.config.sourceScript);}
 syncWebLocked();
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
 const post=value=>frame.value?.contentWindow?.postMessage({run,...value},'*');
 const detailPost=value=>{const target=detailFrame.value?.contentWindow;if(detailActive.value&&detailRun&&target)target.postMessage({run:detailRun,...value},'*');};
 let observer,positionFrame,positionTimer,lastLayout='',stableRect='',stableFrames=0,radiusCache=NaN,radiusAt=0;
 // 每次布局更新重新限制浮窗总面积，窗口缩小时不能放大成整屏遮罩。
 function canFloat(){return !props.preview&&surfaces.value.length>0&&surfaces.value.every(rect=>rect.width<=Math.min(360,Math.max(0,window.innerWidth-32)))&&surfaces.value.reduce((sum,rect)=>sum+rect.width*rect.height,0)<=window.innerWidth*window.innerHeight*.4;}
 // Popover 进入浏览器顶层而不移动 iframe，裁切区域外的点击自然交还桌面。
 function syncSurfaces(){if(destroying||stopping||restarting)return;const element=surface.value,rect=anchor.value?.getBoundingClientRect?.();clip.value=notesClipPath(rect,surfaces.value,window.innerWidth,window.innerHeight);const floating=canFloat()&&view.value==='card';surfaceActive.value=floating;if(element){const visible=!!element.matches?.(':popover-open');if(floating){if(!visible)element.showPopover?.();}else if(visible)element.hidePopover?.();}const next=layout(),key=JSON.stringify(next);frameLayout.value=next;if(key!==lastLayout){lastLayout=key;post({type:'xtab-script:layout',layout:next});}const rectKey=rect?`${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.width)},${Math.round(rect.height)}`:'';  if(rectKey===stableRect)stableFrames+=1;else{stableRect=rectKey;stableFrames=0;}if(floating&&typeof requestAnimationFrame==='function'){if(stableFrames<8){if(positionTimer){clearTimeout(positionTimer);positionTimer=0;}if(positionFrame==null)positionFrame=requestAnimationFrame(()=>{positionFrame=null;syncSurfaces();});}else if(positionFrame==null&&!positionTimer)positionTimer=setTimeout(()=>{positionTimer=0;syncSurfaces();},100);}else{if(positionFrame!=null){cancelAnimationFrame(positionFrame);positionFrame=null;}if(positionTimer){clearTimeout(positionTimer);positionTimer=0;}}}
 function clearSurfaces(){surfaces.value=[];surfaceActive.value=false;lastLayout='';stableRect='';stableFrames=0;if(positionFrame!=null){cancelAnimationFrame(positionFrame);positionFrame=null;}if(positionTimer){clearTimeout(positionTimer);positionTimer=0;}if(surface.value?.matches?.(':popover-open'))surface.value.hidePopover();}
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
 const status=()=>({view:view.value,running:running.value,error:error.value,run,debug:!!debugSink,override:!!overrideSource});
 expose?.({changeView,stop:async()=>{await stop();running.value=false;},status});
 // 卡片宿主在详情打开期间停止轮询与存储检查，关闭详情后按原参数恢复。
 function pauseCard(){try{host?.pause?.();}catch{}}
 function resumeCard(){try{host?.resume?.();}catch{}}
 function destroyDetail(){
  const current=detailHost,target=detailRun?detailFrame.value?.contentWindow:null,id=detailRun;
  detailHost=null;detailRun='';clearTimeout(detailLoadingTimer);detailLoadingTimer=0;
  if(current)try{current.stop();}catch{}
  if(target&&id)try{target.postMessage({type:'xtab-script:dispose',run:id},'*');}catch{}
  detailActive.value=false;detailLoading.value=false;detailError.value='';fullscreen.value=false;view.value='card';
  if(detailDialog.value?.open)try{detailDialog.value.close();}catch{}
 }
 async function openDetail(){
  if(webLocked.value||!running.value||!activeInit)throw Error('组件尚未就绪');
  if(detailActive.value)return;
  previousFocus=globalThis.document?.activeElement;
  view.value='detail';fullscreen.value=false;detailError.value='';detailLoading.value=true;detailRevision.value++;
  detailRun=crypto.randomUUID();detailActive.value=true;pauseCard();
  await nextTick();syncSurfaces();
  const element=detailDialog.value;if(element&&!element.open)try{element.showModal();}catch{}
  clearTimeout(detailLoadingTimer);detailLoadingTimer=setTimeout(()=>{detailLoading.value=false;},5000);
 }
 async function closeDetail(){
  destroyDetail();resumeCard();await nextTick();syncSurfaces();
  if(previousFocus?.isConnected)previousFocus.focus();
 }
 // 详情实例自己的视图请求：关闭详情、切换全屏或只更新标题与尺寸选项。
 function detailRequest(target,params){
  if(typeof params?.fullscreen==='boolean'){fullscreen.value=params.fullscreen;return;}
  if(target==='card')return closeDetail();
  if(target==='detail'){if(params?.options)setDetailOptions(params.options);return;}
  throw Error('视图无效');
 }
 function detailOptions(params){if(params?.options)setDetailOptions(params.options);}
 function initializeDetail(event){
  if(webLocked.value||destroying||restarting||stopping||!running.value||!detailActive.value||detailHost||!activeInit||event?.target&&event.target!==detailFrame.value)return;
  const currentRun=detailRun,target=detailFrame.value?.contentWindow;
  if(!currentRun||!target)return;
  // 详情暂停卡片后接管同一轮询缓存，关闭后卡片恢复即可读取详情更新的结果。
  detailHost=createScriptHost({component:props.data.id+':detail',cacheComponent:props.data.id,storageComponent:props.data.scriptStorageId||props.data.id,runId:currentRun,preview:!!props.preview,initialStorage:props.data.config.scriptStorage||{},readFile:params=>readPluginFile(activePackageKey,params?.path,params?.mode),send:value=>{if(detailActive.value&&detailRun===currentRun)detailPost(value);},onDetail:detailRequest,onPage:params=>{const action=params?.action;if(action==='open'||action==='set'){openPage(params.route||'');return;}throw Error('页面操作无效');},onRoute:params=>{const action=params?.action;if(action==='get')return '';if(action==='set'){openPage(params.route||'');return;}throw Error('页面路由操作无效');},onError:reason=>{if(detailActive.value&&detailRun===currentRun){detailError.value=String(reason?.message||reason);detailLoading.value=false;}}});
  target.postMessage({run:currentRun,type:'xtab-script:init',code:activeInit.code,metadata:jsonValue(activeInit.metadata),layout:jsonValue(layout()),view:'detail',preview:!!props.preview,debug:!!props.debug||!!debugSink,legacyBuiltin:activeInit.legacyBuiltin,initialData:jsonValue(props.data.config.scriptData||{})},'*');
 }
 async function changeView(target,params){
  if(typeof params?.fullscreen==='boolean'){if(detailActive.value)fullscreen.value=params.fullscreen;return;}
  if(!['card','detail'].includes(target))throw Error('视图无效');
  if(target==='detail'){detailOptions(params);return openDetail();}
  return closeDetail();
 }
 // 等待沙箱完成同步清理后再移除 iframe；无响应的脚本不能永久阻止桌面删除。
 function stop(){
  clearSurfaces();clearCard();destroyDetail();activeInit=null;host?.stop();host=null;if(stopping)return stopping;
  const target=activeWindow||frame.value?.contentWindow;if(!target)return Promise.resolve();
  stopping=new Promise(resolve=>{disposedReply=()=>{clearTimeout(cleanupTimer);disposedReply=null;resolve();};cleanupTimer=setTimeout(()=>disposedReply?.(),1000);target.postMessage({type:'xtab-script:dispose',run},'*');});return stopping;
 }
 function stopForImport(){void stop();}
 // 独立页沿用同一组件的桌面实例与存储；地址栏路由由页面宿主负责维护。
 function openPage(route=''){try{const uid=props.data.config.scriptUid||props.data.id;const href=pageUrl({base:location.origin+'/',instance:props.data.id,uid,route});if(globalThis.chrome?.tabs?.create)void chrome.tabs.create({url:href});else window.open(href,'_blank','noopener,noreferrer');}catch(reason){error.value=reason.message;}}
 // 连续重启合并到当前循环，保证最后一次源码和调试状态生效。
 async function restart(){
  if(destroying)return;
  if(restarting){restartQueued=true;return;}
  restarting=true;
  do{
   restartQueued=false;await stop();if(destroying)break;
   view.value='card';fullscreen.value=false;ownDetailHeader.value=false;run=crypto.randomUUID();stopping=null;activeWindow=null;error.value='';activeInit=null;running.value=props.data.config.scriptEnabled!==false;revision.value++;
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
 async function initialize(event){
  if(webLocked.value||destroying||restarting||stopping||!running.value||initializing===run||event?.target&&event.target!==frame.value)return;
  // 已初始化过的 iframe 再次 load 可能是文档重载：先探测存活，确认旧文档已失效后才重建宿主，避免卡片空白。
  if(host){
   if(await pingSandbox())return;
   if(stopping||restarting||destroying||!running.value||event?.target&&event.target!==frame.value)return;
   try{host.stop();}catch{}
   host=null;activeInit=null;initializing=null;
  }
  activeWindow=frame.value?.contentWindow;
  const currentRun=run,target=activeWindow;
  // 初始化按运行代次隔离，旧资源请求不能阻塞新 iframe。
  initializing=currentRun;
  try{let source=overrideSource||props.data.config.sourceScript;
   // 仅识别项目交付过且逐字未改的内置模板，保留无法转换为原生组件的历史业务数据。
   const normalize=text=>typeof text==='string'?text.replace(/\r\n/g,'\n'):text;
   const legacy=[...BUILTINS,...LEGACY_BUILTINS].find(item=>item.id===props.data.config.builtinTemplate&&normalize(item.source)===normalize(source));
   // 云端组件每次加载都检查可安装版本，升级后同步回桌面快照，避免只更新运行包而配置仍是旧源码。
   const pluginId=typeof props.data.config.pluginId==='string'?props.data.config.pluginId.trim():'';
   if(!legacy&&!props.preview&&/^[A-Za-z0-9_-]{1,40}$/.test(pluginId)&&!pluginId.startsWith('local-')&&typeof window.__XTAB_SERVICE==='function'){
    try{
     const runtime=await window.__XTAB_SERVICE('pluginPackage',{action:'runtime',id:pluginId,version:props.data.config.pluginVersion||'',openSource:props.data.config.pluginOpenSource!==false});
     const candidateVersion=typeof runtime?.version==='string'?runtime.version:'';
     const currentVersion=props.data.config.pluginVersion||'';
     if(runtime?.source&&!olderScriptVersion(scriptVersion(runtime.source)||candidateVersion,scriptVersion(source)||currentVersion)&&!retiresWeatherSource(runtime.source,source)){
      source=runtime.source;
      const nextVersion=candidateVersion||currentVersion;
      if(source!==props.data.config.sourceScript||nextVersion!==currentVersion){
       if(typeof window.CustomEvent==='function'&&typeof window.dispatchEvent==='function')try{window.dispatchEvent(new window.CustomEvent('xtab:plugin-runtime',{detail:{pluginId,version:nextVersion,source}}));}catch{}
      }
     }
    }catch{/* 包下载失败不阻塞组件，源码仍可运行 */}
   }
   // 相对路径资源在运行前内联为本机数据；开发者源码保持原始相对路径不变。
   const packageKey=props.data.config.pluginId||props.data.config.scriptUid||'';
   if(packageKey&&typeof resolvePluginSource==='function'){
    try{const resolved=await resolvePluginSource(packageKey,source);source=resolved.code;}catch{/* 资源缓存缺失时使用原源码 */}
   }
   if(run!==currentRun||destroying||stopping||restarting||!running.value)return;
   const code=legacy?source:scriptSource(source);metadata.value=legacy?{name:props.data.name||legacy.name,description:legacy.description||legacy.name}:scriptMetadata(code);ownDetailHeader.value=weatherOwnHeader(code);
   activePackageKey=packageKey;activeInit={code,metadata:{...metadata.value},legacyBuiltin:!!legacy};
   host=createScriptHost({component:props.data.id,storageComponent:props.data.scriptStorageId||props.data.id,runId:run,preview:!!props.preview,initialStorage:props.data.config.scriptStorage||{},readFile:params=>readPluginFile(packageKey,params?.path,params?.mode),send:value=>{if(run===currentRun)target?.postMessage({run:currentRun,...value},'*');},onDetail:changeView,onPage:params=>{const action=params?.action;if(action==='open'||action==='set'){openPage(params.route||'');return;}throw Error('页面操作无效');},onRoute:params=>{const action=params?.action;if(action==='get')return '';if(action==='set'){openPage(params.route||'');return;}throw Error('页面路由操作无效');},onError:reason=>{if(run===currentRun){error.value=String(reason?.message||reason);debugEvent({type:'error',message:error.value});}}});
   // 元数据和实例数据都可能被 Vue 包装为代理，跨窗口前统一复制为普通 JSON。
   // 先提交 iframe 的稳定尺寸，再启动沙箱，避免首次执行时读到旧卡片视口。
   const initialLayout=layout();frameLayout.value=initialLayout;await nextTick();
   if(run!==currentRun||destroying||stopping||restarting||!running.value)return;
   post({type:'xtab-script:init',code,metadata:jsonValue(metadata.value),layout:initialLayout,preview:!!props.preview,debug:!!props.debug||!!debugSink,legacyBuiltin:!!legacy,initialData:jsonValue(props.data.config.scriptData||{})});
  }catch(reason){if(run===currentRun&&!destroying){error.value=String(reason?.message||reason);debugEvent({type:'error',message:error.value,stack:reason?.stack});}}finally{if(initializing===currentRun)initializing=false;}
 }
 function receive(event){
  const data=event?.data;if(!data||typeof data!=='object')return;
  // 沙箱存活回执：只解除对应的探测，不进入后续脚本消息处理。
  if(data.type==='xtab-script:pong'&&typeof data.token==='string'){pings.get(data.token)?.();return;}
  // 详情实例只处理自己的服务与轮询，不改变卡片实例状态或桌面交互。
  if(detailActive.value&&detailRun&&scriptMessage(event,detailFrame.value?.contentWindow,detailRun)){
   const {type,value}=data;
   if(type==='xtab-script:service'){
    const currentHost=detailHost,currentRun=detailRun,id=value?.id;if(typeof id!=='string'||!currentHost)return;
    Promise.resolve().then(()=>currentHost.handle(id,value.service,value.params)).then(result=>{if(detailActive.value&&detailRun===currentRun)detailPost({type:'xtab-script:serviceResult',id,value:result});},reason=>{if(detailActive.value&&detailRun===currentRun)detailPost({type:'xtab-script:serviceResult',id,error:String(reason?.message||reason),errorName:reason?.name});});return;
   }
   if(type==='xtab-script:cancel'){detailHost?.cancel(value?.id);return;}
   if(type==='xtab-script:pollResult'){try{detailHost?.result(value);}catch{}return;}
   if(type==='xtab-script:ready'){detailLoading.value=false;clearTimeout(detailLoadingTimer);detailLoadingTimer=0;debugEvent({type:'ready'});return;}
   if(type==='xtab-script:error'){detailError.value=String(value||'脚本运行失败');detailLoading.value=false;return;}
   if(type==='xtab-script:escape'){void closeDetail().catch(reason=>detailError.value=reason.message);return;}
   if(type==='xtab-script:pointerdown'){document.dispatchEvent(new Event('xtab:widget-pointerdown'));return;}
   if(type==='xtab-script:open'){try{if(!props.preview){const target=value&&typeof value==='object'?value:{url:value,newTab:true};const url=websiteUrl(target.url);if(target.newTab===false)window.location.assign(url);else window.open(url,'_blank','noopener,noreferrer');}}catch(reason){detailError.value=reason.message;}return;}
   if(type==='xtab-script:debug'){debugEvent({type:'log',level:value?.level,args:value?.args,stack:value?.stack});return;}
   return;
  }
  if(!scriptMessage(event,activeWindow||frame.value?.contentWindow,run))return;const {type,value}=data;
  if(type==='xtab-script:disposed'){disposedReply?.();return;}
  if(type==='xtab-script:debug'){debugEvent({type:'log',level:value?.level,args:value?.args,stack:value?.stack});return;}
  if(type==='xtab-script:ready'){debugEvent({type:'ready'});return;}
  if(type==='xtab-script:surfaces'){if(props.preview||stopping||restarting||destroying||!Array.isArray(value)||value.length>32||value.some(rect=>!rect||!['x','y','width','height'].every(key=>Number.isFinite(rect[key]))||rect.width<=0||rect.height<=0||rect.width>Math.min(360,Math.max(0,window.innerWidth-32)))||value.reduce((sum,rect)=>sum+rect.width*rect.height,0)>window.innerWidth*window.innerHeight*.4)return;surfaces.value=value.map(({x,y,width,height})=>({x,y,width,height}));const current=run;void nextTick().then(()=>{if(current===run)syncSurfaces();});return;}
  if(type==='xtab-script:card'){if(!stopping&&!restarting&&!destroying)applyCard(value);return;}
  if(type==='xtab-script:service'){
   const current=run,currentHost=host,id=value?.id;if(typeof id!=='string'||!currentHost)return;
   Promise.resolve().then(()=>currentHost.handle(id,value.service,value.params)).then(result=>{if(current===run)post({type:'xtab-script:serviceResult',id,value:result});},reason=>{if(current===run)post({type:'xtab-script:serviceResult',id,error:String(reason?.message||reason),errorName:reason?.name});});return;
  }
  if(type==='xtab-script:cancel'){host?.cancel(value?.id);return;}
  if(type==='xtab-script:pollResult'){try{host?.result(value);}catch(reason){error.value=reason.message;}return;}
  if(type==='xtab-script:error'){error.value=String(value||'脚本运行失败');debugEvent({type:'error',message:error.value});return;}
  if(type==='xtab-script:escape'){void changeView('card').catch(reason=>error.value=reason.message);return;}
  // 组件 iframe 内的按下不会冒泡到宿主，转发为外层事件供菜单等浮层失去焦点即关闭。
  if(type==='xtab-script:pointerdown'){document.dispatchEvent(new Event('xtab:widget-pointerdown'));return;}
  // 打开网页：默认新标签页；脚本传 newTab:false 时改为替换当前标签页。
  if(type==='xtab-script:open'){try{if(!props.preview){const target=value&&typeof value==='object'?value:{url:value,newTab:true};const url=websiteUrl(target.url);if(target.newTab===false)window.location.assign(url);else window.open(url,'_blank','noopener,noreferrer');}}catch(reason){error.value=reason.message;}return;}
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
  changeView:target=>changeView(target),
 });
 // 布局变化只发消息，不重启编辑器或清空正在编辑的内容。
 watch([()=>props.data.size,()=>theme?.value],()=>void nextTick().then(syncSurfaces));
 watch(anchor,value=>{observer?.disconnect();if(value&&typeof ResizeObserver==='function'){observer=new ResizeObserver(syncSurfaces);observer.observe(value);}});
 window.addEventListener('resize',syncSurfaces);window.addEventListener('scroll',syncSurfaces,true);
 // 渲染模型会被桌面重建；分别比较字段值，时钟更新不得重启脚本。
 watch([()=>props.data.config.sourceScript,()=>props.data.config.scriptEnabled,()=>props.data.config.pluginId,()=>props.data.config.scriptUid,()=>props.data.config.pluginVersion],()=>{syncWebLocked();restart()});window.addEventListener('message',receive);
 window.addEventListener('xtab:dispose-scripts',stopForImport);
 unmounted(()=>{destroying=true;observer?.disconnect();window.removeEventListener('resize',syncSurfaces);window.removeEventListener('scroll',syncSurfaces,true);globalThis.document?.removeEventListener?.('pointerdown',onOutsidePointer,true);clearTimeout(outsideTimer);unregisterCard?.();window.removeEventListener('xtab:dispose-scripts',stopForImport);if(dialog.value?.open)dialog.value.close();if(detailDialog.value?.open)detailDialog.value.close();void stop().finally(()=>window.removeEventListener('message',receive));});
 // 卡片 iframe 始终保持整屏视口与固定偏移，详情打开与否都不改变卡片实例布局。
 function cardFrameStyle(){const value=frameLayout.value;if(props.preview||!value?.stableViewport)return undefined;const bounds=value.cardBounds;return{position:'absolute',left:(surfaceActive.value?0:-bounds.x)+'px',top:(surfaceActive.value?0:-bounds.y)+'px',width:value.viewport.width+'px',height:value.viewport.height+'px',maxWidth:'none',maxHeight:'none',flex:'none'};}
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
 return ()=>{
  // 网页版只读说明：不创建沙箱 iframe，拖动与右键菜单仍由桌面层处理。
  if(webLocked.value)return h('section',{ref:anchor,class:'xtab-script-widget is-web-locked',onClick:event=>event.stopPropagation()},[
   !props.preview?h(WidgetMoveHandle,{anchor:()=>anchor.value,hovered:hovered.value}):null,
   h('div',{class:'xtab-ext-lock',role:'note'},[
    h('span',{class:'xtab-ext-lock-badge'},'仅扩展可用'),
    h('strong',null,'安装 xTab 扩展后即可使用'),
    h('p',null,'该插件会在匹配的网页上运行，网页版没有注入权限。'),
    h('button',{class:'xtab-ext-lock-action',type:'button',onClick:event=>{event.stopPropagation();openExtension();}},'安装扩展'),
   ]),
  ]);
  // 子节点保持固定槽位与固定 key：详情开关与暂停只改属性，Vue 不会移动卡片弹层，iframe 也就不会被重建重载。
  const node=h('section',{ref:anchor,class:['xtab-script-widget',props.preview?'is-preview':''],onMouseenter:()=>hovered.value=true,onMouseleave:()=>hovered.value=false,onClick:event=>event.stopPropagation()},[
  !props.preview?h(WidgetMoveHandle,{key:'handle',anchor:()=>anchor.value,hovered:hovered.value}):null,
  // 卡片弹窗永远是卡片视图，不随详情切换尺寸或层级。
  h('div',{key:'surface',ref:surface,popover:'manual',class:'xtab-script-popover',style:{visibility:running.value?undefined:'hidden'}},!running.value?[]:[h('dialog',{ref:dialog,open:true,class:['xtab-script-surface',surfaceActive.value?'has-surfaces':''],style:{'--script-surfaces-clip':clip.value||undefined},'aria-label':metadata.value.name},[
   h('iframe',{key:revision.value,ref:frame,style:cardFrameStyle(),src:'/sandbox/widget.html',sandbox:'allow-scripts',referrerpolicy:'no-referrer',title:metadata.value.name,allow:"camera 'none'; microphone 'none'; geolocation 'none'",onLoad:initialize}),
   error.value?h('div',{class:'xtab-script-error',role:'alert'},[h('strong',null,'脚本运行出错'),h('span',null,error.value),h('button',{type:'button',onClick:()=>error.value=''},'关闭提示')]):null,
  ])]),
  // 详情弹窗使用独立实例与 iframe：打开时创建，关闭即销毁，卡片实例完全不参与。
  h('dialog',{key:'detail',ref:detailDialog,class:['xtab-script-surface','is-detail',fullscreen.value?'is-fullscreen':'',detail.value.header===false||ownDetailHeader.value?'has-custom-header':'',detail.value.frame?'has-legacy-frame':''],style:{'--script-detail-width':detail.value.width?detail.value.width+'px':undefined,'--script-detail-height':detail.value.height?detail.value.height+'px':undefined,'--script-detail-radius':detail.value.radius!==undefined?detail.value.radius+'px':undefined},'aria-label':metadata.value.name,
   onCancel:event=>{event.preventDefault();void closeDetail();},
   onClick:event=>{const element=detailDialog.value;if(!element)return;const rect=element.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)void closeDetail();}},[
   h('header',{class:'xtab-script-detail-header',style:{display:detail.value.header!==false&&!ownDetailHeader.value?'flex':'none'}},[h('strong',null,metadata.value.name),h('div',{class:'xtab-script-detail-actions'},[
    h('button',{class:'xtab-script-detail-open',type:'button','aria-label':'在标签页打开',title:'在标签页打开',onClick:()=>openPage('')},[pageIcon()]),
    h('button',{class:'xtab-script-detail-full',type:'button','aria-label':fullscreen.value?'退出全屏':'全屏','aria-pressed':fullscreen.value?'true':'false',title:fullscreen.value?'退出全屏':'全屏',onClick:()=>{fullscreen.value=!fullscreen.value;}},[fullscreenIcon()]),
    h('button',{'data-close-detail':'',type:'button','aria-label':'关闭详情',onClick:()=>void closeDetail()},'×'),
   ])]),
   h('div',{class:'xtab-script-detail-body'},[
    detailActive.value?h('iframe',{key:'detail-'+detailRevision.value,ref:detailFrame,src:'/sandbox/widget.html',sandbox:'allow-scripts',referrerpolicy:'no-referrer',title:metadata.value.name,allow:"camera 'none'; microphone 'none'; geolocation 'none'",onLoad:initializeDetail}):null,
    detailLoading.value?h('div',{class:'xtab-script-detail-loading',role:'status','aria-live':'polite'},[h('span',null,'正在加载 '+(metadata.value.name||'组件'))]):null,
   ]),
   detailError.value?h('div',{class:'xtab-script-error',role:'alert'},[h('strong',null,'脚本运行出错'),h('span',null,detailError.value),h('button',{type:'button',onClick:()=>detailError.value=''},'关闭提示')]):null,
  ]),
  h('div',{key:'paused',class:'xtab-script-paused',style:{display:running.value?'none':undefined}},'脚本已暂停'),
 ]);
 // Vue 透传属性会克隆 transition；每次克隆都保留同一宿主的清理等待。
 function leaveHooks(){return{persisted:false,beforeEnter(){},enter(){},leave:(_element,remove)=>{void stop().finally(remove);},clone:leaveHooks};}
 node.transition=leaveHooks();return node;};
}};
