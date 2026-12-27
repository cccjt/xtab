// 原生运行入口：只导入扩展自带的固定模块；与用户脚本沙箱完全分离。
let run='',ready=false,preview=false,expanded=false,kind='',surfaceFrame=0,lastSurfaces='',storage=new Map(),bounds={x:0,y:0,width:165,height:165};
let mounted=null,mountedProps=null,hostActive=true;
const pending=new Map(),nativeFetch=window.fetch.bind(window),root=document.getElementById('root');
root.textContent='正在打开组件…';
const send=(type,value,extra={})=>parent.postMessage({type,run,value,...extra},location.origin);
const local={get length(){return storage.size;},key:index=>[...storage.keys()][index]??null,getItem:key=>storage.get(String(key))??null,
 /** 同值写入跳过全量复制与通知；先验证候选快照配额，再替换原存储。 */
 setItem(key,value){key=String(key);if(!key.startsWith('newtab')&&key!=='apps')return;value=String(value);if(storage.get(key)===value)return;const next=new Map(storage);next.set(key,value);const snapshot=Object.fromEntries(next);if(new TextEncoder().encode(JSON.stringify(snapshot)).length>1048576)throw new DOMException('组件存储已满','QuotaExceededError');storage=next;send('xtab-builtin:store',snapshot);},
 /** 仅实际删除键后同步宿主，避免重复发送未变化的完整状态。 */
 removeItem(key){if(!storage.delete(String(key)))return;send('xtab-builtin:store',Object.fromEntries(storage));},
 /** 空存储无需再次通知，实际清空仍立即生效。 */
 clear(){if(!storage.size)return;storage.clear();send('xtab-builtin:store',{});}};
Object.defineProperty(window,'localStorage',{value:local});
Object.defineProperty(window,'sessionStorage',{value:local});
/** 限定资源和数据通道，参考站 API 只作为内部操作标识，不发送给参考站。 */
window.fetch=async(input,options={})=>{
 const url=new URL(typeof input==='string'||input instanceof URL?String(input):input.url,location.href);
 if(url.origin===location.origin&&url.pathname.startsWith('/builtin/')&&!url.pathname.includes('..')){
  // 词库等外置 JSON 优先从本机资源库读取；未外置的组件资源仍走扩展内文件。
  if(window.__XTAB_FETCH_ASSET__)return window.__XTAB_FETCH_ASSET__(url.pathname,options);
  return nativeFetch(input,options);
 }
 if(url.origin==='https://api.ycwlsoft.com'&&/^\/app\/xtab\/widgets\/artworks\/\d+\/image$/.test(url.pathname))return nativeFetch(url.href,{credentials:'omit',redirect:'error',signal:options.signal});
 let path=url.pathname+url.search;
 if(url.hostname==='api.dictionaryapi.dev'&&/^\/api\/v2\/entries\/en\/[a-zA-Z-]+$/.test(url.pathname))path='/api/dictionary?word='+encodeURIComponent(url.pathname.split('/').pop());
 if(!path.startsWith('/api/')||(options.method&&options.method!=='GET'))throw Error('此操作尚未接入自有服务端');
 if(preview)throw Error('预览不请求在线数据');
 const id=crypto.randomUUID();return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(id);reject(Error('自有数据服务请求超时'));},18000);pending.set(id,{resolve,reject,timer,signal:options.signal});send('xtab-builtin:service',{path},{id});});
};
// 原站实时连接不允许绕过宿主连接外部服务。
for(const key of ['WebSocket','EventSource','RTCPeerConnection'])Object.defineProperty(window,key,{value:class{constructor(){throw Error('实时服务尚未接入自有后端');}}});
navigator.sendBeacon=()=>false;
/** 画布始终保持页面尺寸，卡片仅在指定矩形渲染，详情保持原站桌面断点。 */
function layout(value){bounds=value;const size=value.width>value.height*1.35?'wide':'small';if(mounted&&mountedProps.size!==size){mountedProps={...mountedProps,size};mounted.update(mountedProps);}Object.assign(root.style,{position:'absolute',left:value.x+'px',top:value.y+'px',width:value.width+'px',height:value.height+'px'});root.style.setProperty('--widget-scale',String(Math.max(.4,Math.min(value.height/165,value.width/(value.width>value.height*1.35?352:165)))));}
/** 使用组件既有 active 协议暂停离屏动画和请求，保留实例与用户编辑状态。 */
function updateActivity(){const active=hostActive&&!document.hidden;if(mounted&&mountedProps.active!==active){mountedProps={...mountedProps,active};mounted.update(mountedProps);}}
document.addEventListener('visibilitychange',updateActivity);
/** 浮动便签按实际矩形同步点击区域；合并同帧变化，静止时不持续轮询布局。 */
function reportNoteSurfaces(){
 surfaceFrame=0;
 const regions=[...document.querySelectorAll('.note-window,.note-window__menu,.note-window__delete-confirm,.notes-library,.notes-desktop__notice,[role="dialog"],[data-radix-popper-content-wrapper]')].filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden').slice(0,128).map(el=>{const r=el.getBoundingClientRect();return {x:Math.floor(r.x)-8,y:Math.floor(r.y)-8,width:Math.ceil(r.width)+16,height:Math.ceil(r.height)+16};});
 const key=JSON.stringify(regions);if(key!==lastSurfaces){lastSurfaces=key;send('xtab-builtin:notes-surfaces',regions);}
}
function inspectDialogs(){const next=!!document.querySelector('[role="dialog"],[data-widget-dialog][data-state="open"],.note-window,[data-radix-popper-content-wrapper]');if(next!==expanded){expanded=next;document.documentElement.dataset.expanded=String(next);send('xtab-builtin:expanded',next);}if(kind==='notes'&&!surfaceFrame)surfaceFrame=requestAnimationFrame(reportNoteSurfaces);}
window.addEventListener('resize',()=>{if(kind==='notes')inspectDialogs();});
window.addEventListener('message',async event=>{
 if(event.source!==parent||event.origin!==location.origin)return;
 const data=event.data;if(!data||typeof data.type!=='string')return;
 if(data.type==='xtab-builtin:init'&&!ready){
  ready=true;run=data.run;preview=!!data.preview;hostActive=data.active!==false;kind=data.kind;document.documentElement.dataset.kind=kind;storage=new Map(Object.entries(data.storage||{}));layout(data.bounds);
  // 原生数据库按账号与组件隔离；不读取参考站或其他桌面的数据库。
  const nativeIdbOpen=indexedDB.open.bind(indexedDB);
  const prefix='xtab-native:'+data.namespace+':',open=nativeIdbOpen,remove=indexedDB.deleteDatabase.bind(indexedDB);indexedDB.open=(name,version)=>open(prefix+name,version);indexedDB.deleteDatabase=name=>remove(prefix+name);
  // 月相按需异步读取本机资源，恐龙贴图在游戏组件渲染前同步解析；词库请求由上面的 fetch 适配读取本机资源。
  try{
   const assets=await import('../shared/asset-store.js');
   assets.setAssetFetch(nativeFetch);assets.setAssetIndexedDB({open:nativeIdbOpen});
   window.__XTAB_ASSET_URL__=assets.resolveAssetUrlSync;window.__XTAB_ASSET_URL_ASYNC__=assets.resolveAssetUrl;window.__XTAB_FETCH_ASSET__=assets.fetchAssetResponse;
   if(kind==='games')await assets.preloadAssetUrls({group:'builtin-image'});
  }catch{}
  try{
   const [{nativeWidgets},{mountNativeWidget}]=await Promise.all([import('./assets/widgets-board-DoOa9tEK.js'),import('./assets/entry-8baiCy28.js')]);
   const Component=nativeWidgets[data.kind];
   if(Component){mountedProps={kind:data.kind,size:bounds.width>bounds.height*1.35?'wide':'small',appearance:{color:'theme',opacity:1,frosted:false,blur:0},active:hostActive&&!document.hidden,disabled:false};mounted=mountNativeWidget(root,Component,mountedProps);}
   else{root.textContent='';const {mountLegacyBuiltin}=await import('./legacy-builtins.js');mountLegacyBuiltin(data.template,root,data.legacy,local);}
   new MutationObserver(records=>{if(records.some(record=>record.attributeName!=='style'||kind==='notes'&&record.target.closest('.notes-desktop')))inspectDialogs();}).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['data-state','class','style']});
   inspectDialogs();
   send('xtab-builtin:store',Object.fromEntries(storage));
  }catch(error){send('xtab-builtin:error',error.message);}
  return;
 }
 if(data.run!==run)return;
 if(data.type==='xtab-builtin:active'){hostActive=data.value===true;updateActivity();}
 if(data.type==='xtab-builtin:layout')layout(data.bounds);
 if(data.type==='xtab-builtin:configure'){const button=root.querySelector('button[aria-haspopup="dialog"],button');button?.click();}
 if(data.type==='xtab-builtin:result'){const job=pending.get(data.id);if(!job)return;clearTimeout(job.timer);pending.delete(data.id);if(job.signal?.aborted)job.reject(new DOMException('请求已取消','AbortError'));else if(data.error)job.reject(Error(data.error));else job.resolve(new Response(JSON.stringify(data.value),{headers:{'Content-Type':'application/json'}}));}
 if(data.type==='xtab-builtin:storageError')send('xtab-builtin:error',data.value);
});
// 内置组件默认禁止浏览器原生右键菜单（含输入框、弹窗展开与组件内 stopPropagation）；未展开且组件未自行处理时仍转给宿主卡片菜单。
window.addEventListener('contextmenu',event=>{
 let handled=false;const nativePrevent=typeof event.preventDefault==='function'?event.preventDefault.bind(event):null;
 try{Object.defineProperty(event,'preventDefault',{configurable:true,value(){handled=true;nativePrevent?.();}});}catch{}
 try{for(const name of ['stopPropagation','stopImmediatePropagation']){const native=event[name];if(typeof native==='function')Object.defineProperty(event,name,{configurable:true,value(){handled=true;return native.call(event);}});}}catch{}
 nativePrevent?.();
 queueMicrotask(()=>{if(!handled&&!expanded)send('xtab-builtin:context',{x:event.clientX,y:event.clientY});});
},true);
window.addEventListener('error',event=>send('xtab-builtin:error',event.message));
parent.postMessage({type:'xtab-builtin:ready'},location.origin);

window.addEventListener('xtab-native-account',()=>send('xtab-builtin:account'));
