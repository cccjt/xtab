import {installLocalNetworkPolicy} from './network-policy.js';
import {migrateBuiltins} from './chunks/builtin-migration.js';
import {migrateItabNotes} from './chunks/itab-notes-data.js';
import {migrateBranding} from './chunks/branding.js';
// 在加载任何原版模块前收紧传输层；原版运行时只读本地资源，不调用业务接口。
installLocalNetworkPolicy();
// 原版运行时适配：只传桌面快照，不接触父页后台会话令牌。
const allowed=['menuActiveId','app-openFolder','todo','todoFolder','noteSortBy','calculatorSortBy','app-worldClock','app-worldClock-tzList','app-clock-isShowSecond','app-countdown-dayoff','daysmatter-festival','eatMenus','itab-city','weather','weather-default-city','weather-list','topsearchViewMode','searchTopCategory','search-custom-href','searchHistory','searchList','showAddIconFlag','db:todo','db:todoFolder','db:notes','notesEnableV2','isNotesInited'];
let version=0,instance=0,initialized=false,ready=false,timer,notesTable,last='',capturing=false,again=false;
const send=data=>parent.postMessage({...data,instance},location.origin);
window.__XTAB_OPEN=panel=>send({type:'xtab:open',panel});
// 只承载受控组件服务；账号凭据留在宿主与后台，不进入原版或脚本运行页。
const servicePending=new Map();
window.__XTAB_SERVICE=(service,params={})=>new Promise((resolve,reject)=>{if(servicePending.size>=8){reject(Error('组件服务请求过多，请稍后再试'));return;}const id=crypto.randomUUID(),timer=setTimeout(()=>{servicePending.delete(id);reject(Error('组件服务请求超时'));},20000);servicePending.set(id,{resolve,reject,timer});send({type:'xtab:service',id,service,params});});
// 上传携带 File，必须是结构化克隆；不能经 send 的 JSON 序列化。
window.__XTAB_UPLOAD=file=>new Promise((resolve,reject)=>{if(servicePending.size>=4){reject(Error('上传请求过多，请稍后再试'));return;}const id=crypto.randomUUID(),timer=setTimeout(()=>{servicePending.delete(id);reject(Error('壁纸上传超时'));},35000);servicePending.set(id,{resolve,reject,timer});parent.postMessage({type:'xtab:wallpaperUpload',id,file,instance},location.origin);});
// 每个桌面独立工作副本；实际持久化只经父页版本校验，避免跨标签页提前覆盖。
function isolate(){
 const values=new Map();
 const api={getItem:key=>values.get(String(key))??null,setItem(key,value){values.set(String(key),String(value));schedule();},removeItem(key){values.delete(String(key));schedule();},key:index=>[...values.keys()][index]??null,clear(){values.clear();schedule();},get length(){return values.size;}};
 const storage=new Proxy(api,{ownKeys:()=>[...values.keys()],getOwnPropertyDescriptor:(_target,key)=>values.has(key)?{configurable:true,enumerable:true,value:values.get(key)}:undefined,get:(target,key)=>key in target?target[key]:values.get(key),set:(_target,key,value)=>{api.setItem(key,value);return true;}});
 Object.defineProperty(window,'localStorage',{value:storage});
}
function schedule(){if(!ready)return;clearTimeout(timer);timer=setTimeout(capture,400);}
// 获取完整便签，而不是原版 localStorage 的前 3 条摘要。
async function capture(){
 if(!ready)return;if(capturing){again=true;return;}capturing=true;
 try{const read=key=>{try{return JSON.parse(localStorage.getItem(key)||'null');}catch{return null;}};
  const baseConfig=read('baseConfig'),navConfig=read('navConfig');if(!baseConfig||!navConfig)return;
  const storage={};for(const key of allowed){const value=read(key);if(value!==null)storage[key]=value;}
  const notes=notesTable?await notesTable.toArray():[];
  const snapshot={schemaVersion:2,baseConfig,navConfig,storage,notes};
  const serialized=JSON.stringify(snapshot);if(serialized===last)return;last=serialized;send({type:'xtab:change',snapshot,version});
 }catch(error){send({type:'xtab:error',message:error.message});}finally{capturing=false;if(again){again=false;schedule();}}
}
// 自有账号入口可被旧版不同组件调用，所有入口均转向父页。
window.addEventListener('xtab-capture',schedule);
window.addEventListener('input',()=>send({type:'xtab:editing',editing:true}));
window.addEventListener('focusout',()=>{send({type:'xtab:editing',editing:false});schedule();});
// 账号或备份操作前刷新组件的延迟写入。
async function flushRuntime(){if(!ready)return;const store=await import('./chunks/store-Cj-xEE5r.js'),todo=await import('./chunks/store-BVHxx8ql.js');await store.useNotesStore().persistNow();await todo.u().persistNow();while(capturing)await new Promise(resolve=>setTimeout(resolve,10));await capture();}
window.addEventListener('message',async event=>{
 if(event.source!==parent||event.origin!==location.origin)return;
 const message=event.data;if(message?.type==='xtab:serviceResult'&&message.instance===instance){const task=servicePending.get(message.id);if(task){clearTimeout(task.timer);servicePending.delete(message.id);if(message.error)task.reject(Error(message.error));else task.resolve(message.value);}return;}if(message?.type==='xtab:ack'){version=message.version;return;}
 // 所有登录入口统一进入设置账号页；递增触发值可从任意设置分类重新切回账号。
 if(message?.type==='xtab:settings'&&ready){const globals=await import('./chunks/global-DJKr6lOz.js');if(message.account)globals.settingHandle.active=globals.settingHandle.active===1?3:1;globals.settingHandle.visible=true;return;}
 if(message?.type==='xtab:flush'){await flushRuntime();send({type:'xtab:flushed'});return;}
 if(message?.type!=='xtab:init'||initialized)return;initialized=true;
 try{
  version=message.version;instance=message.instance;window.__XTAB_NAMESPACE=encodeURIComponent(message.key);isolate();
  // 旧内容组件一次性转换为独立脚本；已有脚本及未知系统入口原样保留。
  const migration=migrateBuiltins(message.snapshot);let snapshot=migration.snapshot;
  // 在加载原版表及卡片前迁入便签，避免首次打开空白或后续旧备份覆盖新内容。
  migrateItabNotes(snapshot);
  // 只迁移默认品牌入口及原样新手便签，个人内容不做字符串替换。
  migrateBranding(snapshot);
  // 合并正文可能扩大快照，超出宿主容量时整体回退，保留原入口和数据。
  if(new TextEncoder().encode(JSON.stringify(snapshot)).length>1048576){snapshot=JSON.parse(JSON.stringify(message.snapshot));migration.warning='备忘录迁移后超出桌面容量，已保留原数据；请先备份并精简内容后重试。';}
  localStorage.setItem('baseConfig',JSON.stringify(snapshot.baseConfig));localStorage.setItem('navConfig',JSON.stringify(snapshot.navConfig));
  for(const [key,value] of Object.entries(snapshot.storage))if(allowed.includes(key))localStorage.setItem(key,JSON.stringify(value));
  localStorage.setItem('collectAnalytics','false');localStorage.setItem('showAddIconFlag','true');
  if(message.profile){localStorage.setItem('userInfo',JSON.stringify({_id:message.profile.userId,nickname:message.profile.nickname||message.profile.username||'云创未来用户'}));localStorage.setItem('token','host-session');}else localStorage.removeItem('token');
  if(!window.chrome?.runtime)window.chrome={...(window.chrome||{}),runtime:{onMessage:{addListener(){}},sendMessage(_message,callback){callback?.({});return Promise.resolve({});},getManifest:()=>({version:'1.1.0'}),id:undefined}};
  const db=await import('./chunks/indexdbAppStore-BP0kO0fJ.js');notesTable=db.appStoreNotes;
  await notesTable.db.transaction('rw',notesTable,async()=>{await notesTable.clear();if(snapshot.notes.length)await notesTable.bulkPut(snapshot.notes);await notesTable.put({id:'__itabNotesMeta__',_meta:'sync',since:1});});
  // 与传入快照比较，确保转换后的源码通过已有版本校验保存到宿主。
  last=JSON.stringify(message.snapshot);
  await import('./chunks/main-Cup55hnY.js');
  // 框选在桌面与共享状态初始化之后安装，不提前读取空快照。
  const selection=await import('./chunks/desktop-selection.js');selection.installDesktopSelection();
  ready=true;schedule();send({type:'xtab:ready'});
  if(migration.warning)send({type:'xtab:error',message:migration.warning});
  // 便签事务可能晚于摘要更新，用低频补偿捕获数据库最终内容。
  setInterval(capture,2000);
 }catch(error){send({type:'xtab:error',message:error.message});document.body.textContent='桌面载入失败：'+error.message;}
});
// 旧版缓存分块可能仍带旧品牌提示：在错误组件内兜底替换，避免用户看到旧名称。
const OLD_BRAND=['i','Tab'].join('');
const LEGACY_ERROR_TEXT=[[`当前${OLD_BRAND}版本过低`,'当前版本暂不支持此组件'],['请到官网升级到最新版','请查看 xTab 的最新版本']];
function fixLegacyBrand(){
 const roots=document.querySelectorAll('.text-gray-600.leading-4.bg-white.f13');
 for(const root of roots){
  const stale=root.textContent.includes(OLD_BRAND)||root.textContent.includes('请到官网升级到最新版');
  if(!stale)continue;
  for(const link of root.querySelectorAll('a[href*="itab.link"]'))link.href='https://www.ycwlsoft.com';
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  for(let node;node=walker.nextNode();){
   let value=node.nodeValue;
   for(const [from,to] of LEGACY_ERROR_TEXT)if(value.includes(from))value=value.split(from).join(to);
   if(value!==node.nodeValue)node.nodeValue=value;
  }
 }
}
let brandFixQueued=false;
function scheduleBrandFix(){if(brandFixQueued)return;brandFixQueued=true;requestAnimationFrame(()=>{brandFixQueued=false;fixLegacyBrand();});}
new MutationObserver(records=>{
 for(const record of records){
  if(record.type==='characterData'){if((record.target.nodeValue||'').includes(OLD_BRAND)){scheduleBrandFix();return;}continue;}
  for(const node of record.addedNodes){
   if(node.nodeType===1&&(node.matches?.('.text-gray-600.leading-4.bg-white.f13')||node.querySelector?.('.text-gray-600.leading-4.bg-white.f13'))){scheduleBrandFix();return;}
   if(node.nodeType===3&&(node.nodeValue||'').includes(OLD_BRAND)){scheduleBrandFix();return;}
  }
 }
}).observe(document.documentElement,{childList:true,subtree:true,characterData:true});
fixLegacyBrand();
send({type:'xtab:handshake'});
