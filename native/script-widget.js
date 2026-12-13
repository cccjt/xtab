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

/** dialog 顶层提升显示区域而不搬动 iframe，详情与卡片始终共用一个文档。 */
export default {props:{data:Object,preview:Boolean,debug:Boolean,onDebug:Function},setup(props,context){
 const expose=context?.expose;
 const theme=inject('xtab-widget-theme',null),detail=ref({}),surfaces=ref([]),surfaceActive=ref(false),clip=ref('');
 // 仅公开卡片矩形和视口大小，浮层仍在无同源权限的原 iframe 内。
 const layout=()=>{const value={size:props.data.size||'2x2',theme:theme?.value==='dark'?'dark':'light'},rect=anchor.value?.getBoundingClientRect?.();if(rect){value.cardBounds={x:rect.left,y:rect.top,width:rect.width,height:rect.height};value.viewport={width:window.innerWidth,height:window.innerHeight};const radius=parseFloat(globalThis.getComputedStyle?.(anchor.value)?.borderRadius);if(Number.isFinite(radius))value.cardRadius=radius;}if(canFloat())value.floating=true;return value;};
 // 详情仅接受有限的尺寸和标题选项，脚本不能注入宿主 CSS。
 function setDetailOptions(value){const next={};for(const [key,min,max]of [['width',240,1920],['height',160,1440],['radius',0,40]])if(typeof value?.[key]==='number'&&Number.isFinite(value[key]))next[key]=Math.max(min,Math.min(max,value[key]));if(typeof value?.header==='boolean')next.header=value.header;detail.value=next;}
 const anchor=ref(),hovered=ref(false),frame=ref(),dialog=ref(),revision=ref(0),error=ref(''),view=ref('card'),fullscreen=ref(false),metadata=ref({name:'脚本组件'}),running=ref(props.data.config.scriptEnabled!==false),webLocked=ref(false);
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
 const post=value=>frame.value?.contentWindow?.postMessage({run,...value},'*');
 let observer,positionFrame,lastLayout='';
 // 每次布局更新重新限制浮窗总面积，窗口缩小时不能放大成整屏遮罩。
 function canFloat(){return !props.preview&&surfaces.value.length>0&&surfaces.value.every(rect=>rect.width<=Math.min(360,Math.max(0,window.innerWidth-32)))&&surfaces.value.reduce((sum,rect)=>sum+rect.width*rect.height,0)<=window.innerWidth*window.innerHeight*.4;}
 // Popover 进入浏览器顶层而不移动 iframe，裁切区域外的点击自然交还桌面。
 function syncSurfaces(){if(destroying||stopping||restarting)return;const element=dialog.value,rect=anchor.value?.getBoundingClientRect?.();clip.value=notesClipPath(rect,surfaces.value,window.innerWidth,window.innerHeight);const floating=canFloat()&&view.value==='card';surfaceActive.value=floating;if(element){const visible=!!element.matches?.(':popover-open');if(floating){if(!visible)element.showPopover?.();}else if(visible)element.hidePopover?.();}const next=layout(),key=JSON.stringify(next);if(key!==lastLayout){lastLayout=key;post({type:'xtab-script:layout',layout:next});}if(floating&&positionFrame==null&&typeof requestAnimationFrame==='function')positionFrame=requestAnimationFrame(()=>{positionFrame=null;syncSurfaces();});else if(!floating&&positionFrame!=null){cancelAnimationFrame(positionFrame);positionFrame=null;}}
 function clearSurfaces(){surfaces.value=[];surfaceActive.value=false;lastLayout='';if(positionFrame!=null){cancelAnimationFrame(positionFrame);positionFrame=null;}if(dialog.value?.matches?.(':popover-open'))dialog.value.hidePopover();}
 // 预览调试回传编辑器；桌面卡片只在调试会话连接后回传，正常使用不采集日志。
 const debugEvent=value=>{if(destroying)return;if(props.preview&&props.debug)props.onDebug?.({...value,run});debugSink?.({...value,run});};
 const status=()=>({view:view.value,running:running.value,error:error.value,run,debug:!!debugSink,override:!!overrideSource});
 expose?.({changeView,stop:async()=>{await stop();running.value=false;},status});
 async function changeView(target,params){
  if(typeof params?.fullscreen==='boolean'){if(view.value==='detail')fullscreen.value=params.fullscreen;return;}
  if(!['card','detail'].includes(target))throw Error('视图无效');
  if(target==='detail'&&params?.options)setDetailOptions(params.options);
  if(view.value===target)return;
  const element=dialog.value;if(!element)throw Error('组件尚未就绪');
  const previous=view.value;
  if(target==='card')fullscreen.value=false;
  try{
   if(target==='detail'){previousFocus=document.activeElement;if(element.matches?.(':popover-open'))element.hidePopover();element.close();element.showModal();}
   else{element.close();element.show();}
   view.value=target;await nextTick();syncSurfaces();post({type:'xtab-script:view',view:target});
   if(target==='detail')element.querySelector('[data-close-detail]')?.focus();else if(previousFocus?.isConnected)previousFocus.focus();
  }catch(reason){view.value=previous;if(!element.open)element.show();throw reason;}
 }
 // 等待沙箱完成同步清理后再移除 iframe；无响应的脚本不能永久阻止桌面删除。
 function stop(){
  clearSurfaces();clearCard();host?.stop();host=null;if(stopping)return stopping;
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
   if(dialog.value?.open&&view.value==='detail'){dialog.value.close();dialog.value.show();}
   view.value='card';fullscreen.value=false;run=crypto.randomUUID();stopping=null;activeWindow=null;error.value='';running.value=props.data.config.scriptEnabled!==false;revision.value++;
  }while(restartQueued);
  restarting=false;
 }
 async function initialize(event){
  if(webLocked.value||destroying||restarting||stopping||host||initializing===run||!running.value||event?.target&&event.target!==frame.value)return;activeWindow=frame.value?.contentWindow;
  const currentRun=run,target=activeWindow;
  // 初始化按运行代次隔离，旧资源请求不能阻塞新 iframe。
  initializing=currentRun;
  try{let source=overrideSource||props.data.config.sourceScript;
   // 仅识别项目交付过且逐字未改的内置模板，保留无法转换为原生组件的历史业务数据。
   const normalize=text=>typeof text==='string'?text.replace(/\r\n/g,'\n'):text;
   const legacy=[...BUILTINS,...LEGACY_BUILTINS].find(item=>item.id===props.data.config.builtinTemplate&&normalize(item.source)===normalize(source));
   // 市场组件若声明带资源包，首次运行按需下载并缓存；失败仍用源码继续，资源通过 GM_readFile 报错。
   if(!legacy&&props.data.config.pluginPackage&&!props.preview&&typeof window.__XTAB_SERVICE==='function'){
    try{
     const id=props.data.config.pluginId||'';
     if(id){const runtime=await window.__XTAB_SERVICE('pluginPackage',{action:'runtime',id,version:props.data.config.pluginVersion||'',openSource:props.data.config.pluginOpenSource!==false});if(runtime?.source)source=runtime.source;}
    }catch{/* 包下载失败不阻塞组件，源码仍可运行 */}
   }
   // 相对路径资源在运行前内联为本机数据；开发者源码保持原始相对路径不变。
   const packageKey=props.data.config.pluginId||props.data.config.scriptUid||'';
   if(packageKey&&typeof resolvePluginSource==='function'){
    try{const resolved=await resolvePluginSource(packageKey,source);source=resolved.code;}catch{/* 资源缓存缺失时使用原源码 */}
   }
   if(run!==currentRun||destroying||stopping||restarting||!running.value)return;
   const code=legacy?source:scriptSource(source);metadata.value=legacy?{name:props.data.name||legacy.name,description:legacy.description||legacy.name}:scriptMetadata(code);
   host=createScriptHost({component:props.data.id,storageComponent:props.data.scriptStorageId||props.data.id,runId:run,preview:!!props.preview,initialStorage:props.data.config.scriptStorage||{},readFile:params=>readPluginFile(packageKey,params?.path,params?.mode),send:value=>{if(run===currentRun)target?.postMessage({run:currentRun,...value},'*');},onDetail:changeView,onPage:params=>{const action=params?.action;if(action==='open'||action==='set'){openPage(params.route||'');return;}throw Error('页面操作无效');},onRoute:params=>{const action=params?.action;if(action==='get')return '';if(action==='set'){openPage(params.route||'');return;}throw Error('页面路由操作无效');},onError:reason=>{if(run===currentRun){error.value=String(reason?.message||reason);debugEvent({type:'error',message:error.value});}}});
   // 元数据和实例数据都可能被 Vue 包装为代理，跨窗口前统一复制为普通 JSON。
   post({type:'xtab-script:init',code,metadata:jsonValue(metadata.value),layout:layout(),preview:!!props.preview,debug:!!props.debug||!!debugSink,legacyBuiltin:!!legacy,initialData:jsonValue(props.data.config.scriptData||{})});
  }catch(reason){if(run===currentRun&&!destroying){error.value=String(reason?.message||reason);debugEvent({type:'error',message:error.value,stack:reason?.stack});}}finally{if(initializing===currentRun)initializing=false;}
 }
 function receive(event){
  if(!scriptMessage(event,activeWindow||frame.value?.contentWindow,run))return;const {type,value}=event.data;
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
  if(type==='xtab-script:open'){try{if(!props.preview)window.open(websiteUrl(value),'_blank','noopener,noreferrer');}catch(reason){error.value=reason.message;}return;}
  if(type==='xtab-script:context'&&!props.preview&&view.value==='card'&&Number.isFinite(value?.x)&&Number.isFinite(value?.y)){
   const rect=frame.value.getBoundingClientRect();anchor.value.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:rect.left+Math.max(0,Math.min(rect.width,value.x)),clientY:rect.top+Math.max(0,Math.min(rect.height,value.y))}));
  }
 }
 // 桌面卡片登记调试控制：调试会话可推送临时源码、读取错误并切换详情。
 if(!props.preview)unregisterCard=registerDesktopCard({
  id:props.data.id,
  pluginId:()=>props.data.config.pluginId||'',
  name:()=>metadata.value.name||props.data.name||'脚本组件',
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
 unmounted(()=>{destroying=true;observer?.disconnect();window.removeEventListener('resize',syncSurfaces);window.removeEventListener('scroll',syncSurfaces,true);unregisterCard?.();window.removeEventListener('xtab:dispose-scripts',stopForImport);if(dialog.value?.open)dialog.value.close();void stop().finally(()=>window.removeEventListener('message',receive));});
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
  const node=h('section',{ref:anchor,class:['xtab-script-widget',props.preview?'is-preview':''],onMouseenter:()=>hovered.value=true,onMouseleave:()=>hovered.value=false,onClick:event=>event.stopPropagation()},[
  !props.preview&&view.value==='card'?h(WidgetMoveHandle,{anchor:()=>anchor.value,hovered:hovered.value}):null,
  !running.value?h('div',{class:'xtab-script-paused'},'脚本已暂停'):h('dialog',{ref:dialog,open:true,popover:'manual',class:['xtab-script-surface',view.value==='detail'?'is-detail':'',fullscreen.value?'is-fullscreen':'',detail.value.header===false?'has-custom-header':'',surfaceActive.value?'has-surfaces':''],style:{'--script-surfaces-clip':clip.value||undefined,'--script-detail-width':detail.value.width?detail.value.width+'px':undefined,'--script-detail-height':detail.value.height?detail.value.height+'px':undefined,'--script-detail-radius':detail.value.radius!==undefined?detail.value.radius+'px':undefined}, 'aria-label':metadata.value.name,
   onCancel:event=>{event.preventDefault();void changeView('card');},onClick:event=>{if(event.target===dialog.value&&view.value==='detail'){const rect=dialog.value.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)void changeView('card');}}},[
    h('header',{class:'xtab-script-detail-header',style:{display:view.value==='detail'&&detail.value.header!==false?'flex':'none'}},[h('strong',null,metadata.value.name),h('div',{class:'xtab-script-detail-actions'},[
     h('button',{class:'xtab-script-detail-open',type:'button','aria-label':'在标签页打开',title:'在标签页打开',onClick:()=>openPage('')},[pageIcon()]),
     h('button',{class:'xtab-script-detail-full',type:'button','aria-label':fullscreen.value?'退出全屏':'全屏','aria-pressed':fullscreen.value?'true':'false',title:fullscreen.value?'退出全屏':'全屏',onClick:()=>{fullscreen.value=!fullscreen.value;}},[fullscreenIcon()]),
     h('button',{'data-close-detail':'',type:'button','aria-label':'关闭详情',onClick:()=>void changeView('card')},'×'),
    ])]),
    h('iframe',{key:revision.value,ref:frame,src:'/sandbox/widget.html',sandbox:'allow-scripts',referrerpolicy:'no-referrer',title:metadata.value.name,allow:"camera 'none'; microphone 'none'; geolocation 'none'",onLoad:initialize}),
    error.value?h('div',{class:'xtab-script-error',role:'alert'},[h('strong',null,'脚本运行出错'),h('span',null,error.value),h('button',{type:'button',onClick:()=>error.value=''},'关闭提示')]):null,
   ]),
 ]);
 // Vue 透传属性会克隆 transition；每次克隆都保留同一宿主的清理等待。
 function leaveHooks(){return{persisted:false,beforeEnter(){},enter(){},leave:(_element,remove)=>{void stop().finally(remove);},clone:leaveHooks};}
 node.transition=leaveHooks();return node;};
}};
