import {installLocalNetworkPolicy} from './network-policy.js?v=v1118';
import {migrateXtabNotes} from './chunks/xtab-notes-data.js?v=v1118';
import {migrateBranding} from './chunks/branding.js?v=v1118';
import {preloadAssetUrls,resolveAssetUrl,resolveAssetUrlSync,setAssetFetch} from '../shared/asset-store.js?v=v1118';
// 在加载任何原版模块前收紧传输层；原版运行时只读本地资源，不调用业务接口。
const __xtabNativeFetch=typeof window.fetch==='function'?window.fetch.bind(window):null;
installLocalNetworkPolicy();
// 原版运行时适配：只传桌面快照，不接触父页后台会话令牌。
const allowed=['menuActiveId','app-openFolder','todo','todoFolder','noteSortBy','calculatorSortBy','app-worldClock','app-worldClock-tzList','app-clock-isShowSecond','app-countdown-dayoff','daysmatter-festival','eatMenus','xtab-city','weather','weather-default-city','weather-list','topsearchViewMode','searchTopCategory','search-custom-href','searchHistory','searchList','showAddIconFlag','db:todo','db:todoFolder','db:notes','notesEnableV2','isNotesInited'];
let version=0,instance=0,initialized=false,ready=false,timer,notesTable,last='',capturing=false,again=false;
const send=data=>parent.postMessage({...data,instance},location.origin);
window.__XTAB_OPEN=panel=>send({type:'xtab:open',panel});
// 只承载受控组件服务；账号凭据留在宿主与后台，不进入原版或脚本运行页。
const servicePending=new Map();
// 挂载中的组件可先读取缓存；在线数据统一等桌面首帧之后，等待不计入请求超时。
let releaseServices;
const desktopPainted=new Promise(resolve=>{releaseServices=resolve;});
// 组件服务唯一通道：桌面首帧前的内部调用直接复用，不再重复等待绘制；脚本请求不设并发上限。
function callService(service,params={},timeout=20000){
 return new Promise((resolve,reject)=>{
  const id=crypto.randomUUID(),timer=timeout>0?setTimeout(()=>{servicePending.delete(id);reject(Error('组件服务请求超时'));},timeout):undefined;
  servicePending.set(id,{resolve,reject,timer});send({type:'xtab:service',id,service,params});
 });
}
// 脚本网络超时由调用方指定，存储等待真实回执，不叠加桥接层的固定超时。
window.__XTAB_SERVICE=async(service,params={})=>{await desktopPainted;return callService(service,params,['scriptFetch','scriptStorage','scriptSchedule'].includes(service)?0:service==='pluginPackage'?120000:20000);};
// 上传携带 File，必须是结构化克隆；不能经 send 的 JSON 序列化。官方壁纸可附带封面与名称。
window.__XTAB_UPLOAD=(file,meta={})=>new Promise((resolve,reject)=>{
 if(servicePending.size>=4){reject(Error('上传请求过多，请稍后再试'));return;}
 const id=crypto.randomUUID(),official=meta?.kind==='official';
 const timer=setTimeout(()=>{servicePending.delete(id);reject(Error(official?'官方壁纸上传超时':'壁纸上传超时'));},official?660000:35000);
 servicePending.set(id,{resolve,reject,timer});
 parent.postMessage({type:'xtab:wallpaperUpload',id,file,instance,
  kind:official?'official':undefined,
  cover:official?(meta.cover instanceof File?meta.cover:null):undefined,
  name:official&&typeof meta.name==='string'?meta.name.slice(0,120):undefined},location.origin);
});
// 每个桌面独立工作副本；实际持久化只经父页版本校验，避免跨标签页提前覆盖。
function isolate(){
 const values=new Map();
 // 相同值不触发全量捕获；原版组件重复写缓存时不再解析、克隆整个桌面。
 const api={getItem:key=>values.get(String(key))??null,setItem(key,value){key=String(key);value=String(value);if(values.get(key)===value)return;values.set(key,value);schedule();},removeItem(key){if(values.delete(String(key)))schedule();},key:index=>[...values.keys()][index]??null,clear(){if(!values.size)return;values.clear();schedule();},get length(){return values.size;}};
 const storage=new Proxy(api,{ownKeys:()=>[...values.keys()],getOwnPropertyDescriptor:(_target,key)=>values.has(key)?{configurable:true,enumerable:true,value:values.get(key)}:undefined,get:(target,key)=>key in target?target[key]:values.get(key),set:(_target,key,value)=>{api.setItem(key,value);return true;}});
 Object.defineProperty(window,'localStorage',{value:storage});
}
function schedule(){if(!ready)return;clearTimeout(timer);timer=setTimeout(capture,400);}
// 官方壁纸地址带十分钟签名；桌面里保存的旧地址需要按 ID 续期，比较时忽略查询串。
const officialMedia=/\/xtab\/wallpapers\/official\/(?:media|cover)\/([0-9a-f]{32})/;
const fallbackWallpaperUrl='/xtab/assets/startup-wallpaper.svg';
let originalWallpaper=null,renderedWallpaper=null,lastCachedWallpaper='';
/** 本地对象地址和兜底只用于渲染；捕获时恢复原选择，遮罩等编辑仍正常保存。 */
function restoreWallpaper(snapshot){
 const wallpaper=snapshot&&snapshot.baseConfig&&snapshot.baseConfig.wallpaper;
 if(!originalWallpaper||!renderedWallpaper||!wallpaper||String(wallpaper.type)!==String(renderedWallpaper.type)||wallpaper.src!==renderedWallpaper.src||wallpaper.thumb!==renderedWallpaper.thumb)return snapshot;
 return {...snapshot,baseConfig:{...snapshot.baseConfig,wallpaper:{...wallpaper,...originalWallpaper}}};
}
/** 去掉官方壁纸地址的签名参数，避免每次续期都被当成用户编辑。 */
function signatureFree(snapshot){
 const wallpaper=snapshot&&snapshot.baseConfig&&snapshot.baseConfig.wallpaper;
 if(!wallpaper)return snapshot;
 const strip=value=>{const text=String(value||''),match=text.match(officialMedia);return match?text.slice(0,match.index+match[0].length):text;};
 const src=strip(wallpaper.src),thumb=strip(wallpaper.thumb);
 if(src===String(wallpaper.src||'')&&thumb===String(wallpaper.thumb||''))return snapshot;
 return {...snapshot,baseConfig:{...snapshot.baseConfig,wallpaper:{...wallpaper,src,thumb}}};
}
/** 按 ID 续签；失败使用随包交付的小壁纸，不让过期视频和封面继续请求。 */
async function renewWallpaper(snapshot){
 originalWallpaper=null;renderedWallpaper=null;
 const wallpaper=snapshot&&snapshot.baseConfig&&snapshot.baseConfig.wallpaper;
 const match=wallpaper?officialMedia.exec(String(wallpaper.src||'')):null;
 if(!match)return;
 const expires=Number((/[?&]e=(\d+)/.exec(String(wallpaper.src))||[])[1]||0);
 // 地址仍在有效期内时跳过，避免每次打开都多一次请求。
 if(expires*1000>Date.now()+60000)return;
 try{
  const value=await callService('wallpaper',{action:'officialResolve',id:match[1]},3000);
  if(value&&typeof value.url==='string'&&value.url&&typeof value.thumb==='string'&&value.thumb){
   wallpaper.src=value.url;wallpaper.thumb=value.thumb;return;
  }
 }catch{/* 离线、403 或超时只影响壁纸，仍正常进入桌面。 */}
 originalWallpaper={type:wallpaper.type,src:wallpaper.src,thumb:wallpaper.thumb};
 wallpaper.type=1;wallpaper.src=fallbackWallpaperUrl;wallpaper.thumb=fallbackWallpaperUrl;
 renderedWallpaper={type:wallpaper.type,src:wallpaper.src,thumb:wallpaper.thumb};
}
/** 缓存身份不包含遮罩等展示设置，避免每次编辑都重复下载。 */
function wallpaperCacheKey(snapshot){
 const wallpaper=signatureFree(snapshot)?.baseConfig?.wallpaper||{};
 return JSON.stringify([String(wallpaper.type),wallpaper.src,wallpaper.thumb]);
}
/** 启动先读本地二进制，命中时完全跳过官方签名与网络。 */
async function prepareWallpaper(snapshot){
 originalWallpaper=null;renderedWallpaper=null;lastCachedWallpaper='';
 const wallpaper=snapshot?.baseConfig?.wallpaper;if(!wallpaper)return;
 try{
  const cached=await callService('wallpaperCache',{action:'read',wallpaper},3000);
  if(cached?.src&&cached?.thumb){
   lastCachedWallpaper=wallpaperCacheKey(snapshot);
   originalWallpaper={type:wallpaper.type,src:wallpaper.src,thumb:wallpaper.thumb};
   wallpaper.src=cached.src;wallpaper.thumb=cached.thumb;
   renderedWallpaper={type:wallpaper.type,src:wallpaper.src,thumb:wallpaper.thumb};return;
  }
 }catch{/* 本地存储不可用时仍可在线打开桌面。 */}
 await renewWallpaper(snapshot);
}
/** 首屏后和壁纸切换时下载；失败保留旧缓存，本次页面不循环重试。 */
async function cacheWallpaper(snapshot){
 const displayed=snapshot?.baseConfig?.wallpaper;
 if(!displayed||(originalWallpaper&&displayed.src===fallbackWallpaperUrl))return;
 const restored=restoreWallpaper(snapshot),wallpaper=restored.baseConfig.wallpaper,key=wallpaperCacheKey(restored);
 if(key===lastCachedWallpaper)return;lastCachedWallpaper=key;
 try{
  const cached=await callService('wallpaperCache',{action:'read',wallpaper},3000);
  if(!cached)await callService('wallpaperCache',{action:'save',wallpaper},0);
 }catch{/* 下载或空间不足不阻塞编辑，也不把本地地址写入桌面。 */}
}
// 获取完整便签，而不是原版 localStorage 的前 3 条摘要。
async function capture(){
 if(!ready)return;if(capturing){again=true;return;}capturing=true;
 try{const read=key=>{try{return JSON.parse(localStorage.getItem(key)||'null');}catch{return null;}};
  const baseConfig=read('baseConfig'),navConfig=read('navConfig');if(!baseConfig||!navConfig)return;
  void cacheWallpaper({baseConfig});
  const storage={};for(const key of allowed){const value=read(key);if(value!==null)storage[key]=value;}
  const notes=notesTable?await notesTable.toArray():[];
  const snapshot=restoreWallpaper({schemaVersion:2,baseConfig,navConfig,storage,notes});
  const serialized=JSON.stringify(signatureFree(snapshot));if(serialized===last)return;last=serialized;send({type:'xtab:change',snapshot,version});
 }catch(error){send({type:'xtab:error',message:error.message});}finally{capturing=false;if(again){again=false;schedule();}}
}
// 自有账号入口可被旧版不同组件调用，所有入口均转向父页。
window.addEventListener('xtab-capture',schedule);
window.addEventListener('input',()=>send({type:'xtab:editing',editing:true}));
window.addEventListener('focusout',()=>{send({type:'xtab:editing',editing:false});schedule();});
// 账号或备份操作前刷新组件的延迟写入。
async function flushRuntime(){if(!ready)return;const store=await import('./chunks/store-Cj-xEE5r.js?v=v1118'),todo=await import('./chunks/store-BVHxx8ql.js?v=v1118');await store.useNotesStore().persistNow();await todo.u().persistNow();while(capturing)await new Promise(resolve=>setTimeout(resolve,10));await capture();}
// 主模块会异步注册本地组件后才挂载，必须观察真实 DOM，再让浏览器完成一帧绘制。
async function waitForDesktopPaint(){
 const root=document.getElementById('app');
 if(!root.firstElementChild)await new Promise(resolve=>{const observer=new MutationObserver(()=>{if(root.firstElementChild){observer.disconnect();resolve();}});observer.observe(root,{childList:true});});
 await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
}
/** AI 截图前定位组件：必要时切到目标分组，返回相对桌面视口的矩形。 */
async function rectFor(message){
 const itemId=String(message?.itemId||'');if(!itemId)return {found:false};
 const groupId=String(message?.groupId||'');
 if(groupId)try{const {s:setActive}=await import('./chunks/globStorageState-Ci2MglOw.js?v=v1118');setActive(groupId);}catch{}
 let element;
 for(let attempt=0;attempt<24;attempt++){
  element=[...document.querySelectorAll('.app-item')].find(node=>node.getAttribute('data-dragid')===itemId);
  if(element)break;
  await new Promise(resolve=>setTimeout(resolve,60));
 }
 if(!element)return {found:false};
 element.scrollIntoView({block:'nearest',inline:'nearest'});
 await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 const rect=element.getBoundingClientRect();
 return {found:true,rect:{x:rect.x,y:rect.y,width:rect.width,height:rect.height},name:element.querySelector('.app-item-title')?.textContent?.trim()||''};
}
/** 分享链接自带组件源码：按桌面原生添加流程落位，只写组件与唯一 ID。 */
async function importSharedComponent(payload){ try{
  const {decodeShare}=await import('./chunks/script-share.js?v=v1118');
  const data=await decodeShare(payload);
  const {scriptMetadata}=await import('./chunks/script-model.js?v=v1118');
  const metadata=scriptMetadata(data.source);
  const {default:add}=await import('./chunks/addToDesk-DdSV-SpL.js?v=v1118');
  add({type:'component',component:'xtabScript',customIcon:true,name:metadata.name,description:metadata.description,size:data.size||'2x2',config:{sourceScript:data.source,scriptEnabled:true,scriptStorage:{},scriptData:{},scriptUid:data.uid}});
  setTimeout(()=>window.dispatchEvent(new Event('xtab-capture')),0);
 }catch(error){send({type:'xtab:error',message:'导入分享组件失败：'+(error?.message||error)});}
}
window.addEventListener('message',async event=>{
 if(event.source!==parent||event.origin!==location.origin)return;
 const message=event.data;if(message?.type==='xtab:serviceResult'&&message.instance===instance){const task=servicePending.get(message.id);if(task){clearTimeout(task.timer);servicePending.delete(message.id);if(message.error)task.reject(Object.assign(Error(message.error),{name:message.errorName||'Error'}));else task.resolve(message.value);}return;}if(message?.type==='xtab:ack'){version=message.version;return;}
 // 所有登录入口统一进入设置账号页；递增触发值可从任意设置分类重新切回账号。
 if(message?.type==='xtab:settings'&&ready){const globals=await import('./chunks/global-DJKr6lOz.js?v=v1118');if(message.account)globals.settingHandle.active=globals.settingHandle.active===1?3:1;globals.settingHandle.visible=true;return;}
 // 网页插件面板的「管理」直达「我的插件」，不再停在商城首页。
 if(message?.type==='xtab:plugins'&&ready){const globals=await import('./chunks/global-DJKr6lOz.js?v=v1118');globals.dialogIcon.data={panel:'library'};globals.dialogIcon.visible=true;return;}
 // AI 截图只返回组件位置，不发送桌面数据或脚本内容。
 if(message?.type==='xtab:rect'&&ready){void rectFor(message).then(result=>send({type:'xtab:rectResult',id:message.id,...result})).catch(()=>send({type:'xtab:rectResult',id:message.id,found:false}));return;}
 // AI 设置页跟随宿主状态实时刷新，不再由 iframe 轮询服务。
 if(message?.type==='xtab:aiState'){window.dispatchEvent(new CustomEvent('xtab-ai-state',{detail:{settings:message.settings,state:message.state}}));return;}
 // 头像只更新UserInfo中的图片地址，由响应式存储直接刷新侧栏头像，不触发桌面保存。
 if(message?.type==='xtab:avatar'&&ready){const {useUserInfo}=await import('./chunks/userInfo-1AiSjoSi.js?v=v1118');useUserInfo().value.avatar=String(message.avatar||'');return;}
 if(message?.type==='xtab:flush'){await flushRuntime();send({type:'xtab:flushed'});return;}
 // 导入业务存储前先停下旧脚本，回执后才允许覆盖同一组件的数据。
 if(message?.type==='xtab:dispose-scripts'){window.dispatchEvent(new Event('xtab:dispose-scripts'));send({type:'xtab:scriptsDisposed',id:message.id});return;}
 if(message?.type!=='xtab:init'||initialized)return;initialized=true;
 try{
  version=message.version;instance=message.instance;window.__XTAB_NAMESPACE=encodeURIComponent(message.key);isolate();
  // 服务端初始化配置随消息到达：默认桌面供重置使用，目录驱动组件库，快照兜底壁纸列表。
  window.__XTAB_DEFAULTS=message.defaults||null;
  window.__XTAB_CATALOG=Array.isArray(message.catalog)?message.catalog:[];
  window.__XTAB_WALLHAVEN=message.wallhaven||null;
  // 旧内容组件一次性转换为独立脚本；已有脚本及未知系统入口原样保留。
  const {migrateBuiltins}=await import('./chunks/builtin-migration.js?v=v1118');
  const migration=migrateBuiltins(message.snapshot);let snapshot=migration.snapshot;
  // 在加载原版表及卡片前迁入便签，避免首次打开空白或后续旧备份覆盖新内容。
  migrateXtabNotes(snapshot);
  // 只迁移默认品牌入口及原样新手便签，个人内容不做字符串替换。
  migrateBranding(snapshot);
  // 桌面里存的官方壁纸地址十分钟后失效，渲染前按 ID 换取新签名。
  await prepareWallpaper(snapshot);
  localStorage.setItem('baseConfig',JSON.stringify(snapshot.baseConfig));localStorage.setItem('navConfig',JSON.stringify(snapshot.navConfig));
  for(const [key,value] of Object.entries(snapshot.storage))if(allowed.includes(key))localStorage.setItem(key,JSON.stringify(value));
  localStorage.setItem('collectAnalytics','false');localStorage.setItem('showAddIconFlag','true');
  // 原版本地目录与壁纸兜底读取当前快照，不再引用内置默认站点。
  window.__XTAB_DESKTOP=snapshot;
  // 外置壁纸与月相在页面启动阶段解析；资源库只访问随扩展交付的清单与固定 CDN。
  setAssetFetch(__xtabNativeFetch);window.__XTAB_ASSET_URL__=resolveAssetUrlSync;window.__XTAB_ASSET_URL_ASYNC__=resolveAssetUrl;
  try{const pending=window.chrome?.runtime?.sendMessage?.({type:'assetPrefetch'});pending?.catch?.(()=>{});}catch{}
  // 退出登录必须同时清掉userInfo，否则侧栏会残留上一个账号的昵称和头像。
  if(message.profile){localStorage.setItem('userInfo',JSON.stringify({_id:message.profile.userId,nickname:message.profile.nickname||message.profile.username||'云创未来用户',avatar:message.profile.avatar||''}));localStorage.setItem('token','host-session');}else{localStorage.removeItem('userInfo');localStorage.removeItem('token');}
  if(!window.chrome?.runtime)window.chrome={...(window.chrome||{}),runtime:{onMessage:{addListener(){}},sendMessage(_message,callback){callback?.({});return Promise.resolve({});},getManifest:()=>({version:'1.2.1'}),id:undefined}};
  const db=await import('./chunks/indexdbAppStore-BP0kO0fJ.js?v=v1118');notesTable=db.appStoreNotes;
  await notesTable.db.transaction('rw',notesTable,async()=>{await notesTable.clear();if(snapshot.notes.length)await notesTable.bulkPut(snapshot.notes);await notesTable.put({id:'__xtabNotesMeta__',_meta:'sync',since:1});});
  // 与传入快照比较，确保转换后的源码通过已有版本校验保存到宿主；壁纸签名差异不算编辑。
  last=JSON.stringify(signatureFree(message.snapshot));
  // 默认壁纸数组在模块初始化时读取地址，必须先把本机对象 URL 准备好。
  await preloadAssetUrls({group:'xtab-offline'});
  await import('./chunks/main-Cup55hnY.js?v=v1118');
  await waitForDesktopPaint();
  // 框选在桌面与共享状态初始化之后安装，不提前读取空快照。
  const selection=await import('./chunks/desktop-selection.js?v=v1118');selection.installDesktopSelection();
  ready=true;schedule();send({type:'xtab:ready'});releaseServices();
  if(message.pendingShare)void importSharedComponent(message.pendingShare);
  // 首屏后在响应式桌面上修复旧默认蓝底，完成后沿用现有保存链路，不卡住打开新标签页。
  void(async()=>{const {repairLegacyIconBackgrounds}=await import('./chunks/url-icon-image.js?v=v1118'),{b:nav}=await import('./chunks/globStorageState-Ci2MglOw.js?v=v1118');if(await repairLegacyIconBackgrounds(nav().value)){const {SAVE_CONFIG}=await import('./chunks/save_config-IJEg7Ryt.js?v=v1118');await SAVE_CONFIG('navConfig');}})().catch(()=>{});
  if(migration.warning)send({type:'xtab:error',message:migration.warning});
  // 配置写入与便签事务完成均通知 schedule，空闲时无需扫描正文和序列化桌面。
 }catch(error){send({type:'xtab:error',message:error.message});document.body.textContent='桌面载入失败：'+error.message;}
});
send({type:'xtab:handshake'});
