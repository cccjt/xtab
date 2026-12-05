import {createDesktop,validateDesktop,portableDesktop,type Desktop} from './native-model';
import {readStore,writeStore,withStoreLock} from './storage';
import {api,ApiError,sendSms,login,avatarOf,type Session,type Profile} from './auth';
import {decideSync,type LocalDocument,type Remote} from './sync';
import {syncNotes,withoutNotes,noteRows,markChanges,stable} from './notes-sync';
export interface ViewState {key:string;document:LocalDocument;profile:Profile|null}
export type Message={type:'load'|'sync'|'logout'|'sendSms'|'login'|'save'|'import'|'resolve'|'importGuest'|'avatar'|'exit'|'recover';key?:string;version?:number;desktop?:Desktop;account?:string;secret?:string;mode?:'password'|'sms';choice?:'local'|'cloud';avatar?:string|null;automatic?:boolean;startup?:boolean;closing?:boolean;baseline?:Desktop};
let queue:Promise<unknown>=Promise.resolve();let debounce:ReturnType<typeof setTimeout>|undefined;let openedKey:string|undefined;
/** 后台队列与网页跨标签页锁共同保护读取、版本校验和落盘这一完整操作。 */
export function dispatch(message:Message):Promise<ViewState>{const result=queue.then(()=>withStoreLock(()=>handle(message)));queue=result.catch(()=>undefined);return result;}
/** 为访客及每个用户读取独立桌面分区。 */
async function context():Promise<ViewState&{session?:Session}>{const session=await readStore<Session|null>('session');const key=session?'user:'+session.profile.userId:'guest';let document=await readStore<LocalDocument>(key);if(document&&Number(document.snapshot.schemaVersion)===1){await writeStore('legacy:'+key,document);document.snapshot=validateDesktop(document.snapshot);document.version++;document.dirty=true;await writeStore(key,document);}if(!document){document={snapshot:validateDesktop(createDesktop()),version:0,baseRevision:0,dirty:false};await writeStore(key,document);}return {key,document,profile:session?.profile??null,session:session??undefined};}
/** 公开状态不包含令牌。 */
function view(ctx:ViewState):ViewState{const d=ctx.document,n=d.notesSync;return {key:ctx.key,document:{...d,dirty:d.dirty||!!n?.dirty,error:d.error||n?.error,conflict:d.conflict||(n?.conflict?{revision:n.conflict.revision,schemaVersion:2,snapshot:n.conflict.notes?{...d.snapshot,notes:n.conflict.notes}:null,updatedAt:n.conflict.updatedAt||null}:undefined)},profile:ctx.profile};}
/** 标记本地修改并保留版本，标签页之间通过 storage 事件刷新。 */
async function persist(ctx:ViewState):Promise<ViewState>{await writeStore(ctx.key,ctx.document);return view(ctx);}
/** 修改后等待 3 秒再同步，新修改重置计时，只上传最后一次完整设置。 */
function schedule(key:string):void {clearTimeout(debounce);debounce=setTimeout(()=>{debounce=undefined;void dispatch({type:'sync',key}).catch(()=>undefined);},3000);if(globalThis.chrome?.alarms)void chrome.alarms.create('xtab-sync',{periodInMinutes:1});}
/** 检查服务端快照完整性，避免错误接口响应覆盖本地桌面。 */
function remoteValid(value:Remote,local?:LocalDocument):Remote {if(!value||!Number.isSafeInteger(value.revision)||value.revision<0||![1,2].includes(value.schemaVersion)||(value.revision>0&&!value.snapshot&&!(value.unchanged===true&&local&&value.revision===local.baseRevision&&value.md5===local.cloudMd5&&typeof value.md5==='string'&&/^[a-f0-9]{32}$/.test(value.md5))))throw Error('云端桌面响应无效');if(value.snapshot)value.snapshot=validateDesktop(value.snapshot);return value;}
/** 同步时先检查云端版本；异常只改变状态，保留用户本地数据。 */
async function synchronize(ctx:Awaited<ReturnType<typeof context>>,choice?:'local'|'cloud',closing=false):Promise<ViewState>{if(!ctx.session||ctx.document.authExpired)return view(ctx);const d=ctx.document,beforeSync=validateDesktop(ctx.document.snapshot);
 // 便签冲突只作用于便签，桌面冲突只作用于布局，不能用同一次选择覆盖无关内容。
 const notesChoice=choice&&!d.conflict&&d.notesSync?.conflict?choice:undefined;
 const desktopChoice=notesChoice?undefined:choice;
 const query=!desktopChoice&&d.cloudMd5&&d.notesSync?.initialized?{knownMd5:d.cloudMd5,knownRevision:String(d.baseRevision)}:undefined;
 const call=(body?:unknown,params?:Record<string,string>)=>api<Remote>('/app/xtab/desktop',ctx.session!.token,body,params,{keepalive:closing});
 let notesAttempted=false;
 try{
  const remote=remoteValid(await call(undefined,query),d);
  // 先把旧云端正文交给独立接口，确认后才允许剥离桌面正文。
  notesAttempted=true;await syncNotes(d,ctx.session.token,remote.snapshot?noteRows(remote.snapshot):[],notesChoice,closing);
  await persist(ctx);
  let action=remote.revision===0&&d.baseRevision===0?'push':decideSync(d,remote.revision);
  if(desktopChoice){d.backup=validateDesktop(d.snapshot);if(desktopChoice==='cloud'&&!remote.snapshot)throw Error('云端尚无桌面，不能替换本地数据');action=desktopChoice==='local'?'push':'pull';}
  if(action==='conflict'){d.conflict=remote;d.error='检测到其他设备的修改，请选择要保留的版本';}
  else if(action==='pull'){
   const candidate=validateDesktop(remote.snapshot);candidate.notes=d.snapshot.notes;delete candidate.storage['db:notes'];const next=validateDesktop(candidate);
   d.backup=validateDesktop(d.snapshot);d.snapshot=next;
   d.version++;d.baseRevision=remote.revision;d.cloudMd5=remote.md5||undefined;d.dirty=false;delete d.conflict;delete d.error;d.lastSynced=new Date().toISOString();d.localSavedAt=d.lastSynced;
  }else if(action==='push'){
   if(!d.notesSync?.initialized)throw Error('备忘录尚未迁移成功，已保留本地设置，请稍后重试');
   const result=remoteValid(await call({baseRevision:remote.revision,schemaVersion:2,snapshot:portableDesktop(withoutNotes(d.snapshot))}));d.baseRevision=result.revision;d.cloudMd5=result.md5||undefined;d.dirty=false;delete d.conflict;delete d.error;d.lastSynced=new Date().toISOString();
  }else{d.cloudMd5=remote.md5||undefined;delete d.error;delete d.conflict;d.lastSynced=new Date().toISOString();}
  // 清除旧桌面正文只在独立存储确认后安排，使用当前版本 CAS，不能提前删除旧云端副本。
  if(d.notesSync?.initialized&&!d.notesSync.error&&remote.snapshot&&stable(remote.snapshot)!==stable(withoutNotes(remote.snapshot))&&action!=='conflict'&&action!=='push'){
   const result=remoteValid(await call({baseRevision:d.baseRevision,schemaVersion:2,snapshot:portableDesktop(withoutNotes(d.snapshot))}));d.baseRevision=result.revision;d.cloudMd5=result.md5||undefined;
  }
 }catch(e){if(e instanceof ApiError&&e.status===401)d.authExpired=true;d.error=d.authExpired?'登录已过期，请重新登录':e instanceof Error?e.message:'同步失败';if(e instanceof ApiError&&e.status===409){try{d.conflict=remoteValid(await api<Remote>('/app/xtab/desktop',ctx.session.token));}catch{/* 下次同步重试读取冲突版本。 */}}}
 // 布局接口故障不阻断已迁移的独立备忘录；首次迁移仍需确认旧云端正文。
 if(!notesAttempted&&d.notesSync?.initialized&&!d.authExpired)await syncNotes(d,ctx.session.token,[],notesChoice,closing);
 // 同一次同步同时拉取布局和便签时，恢复副本保留同步开始前的完整内容。
 if(stable(d.snapshot)!==stable(beforeSync))d.backup=beforeSync;
 return persist(ctx);
}
/** 执行限定命令，任何页面传入的账号分区必须与当前会话一致。 */
async function handle(m:Message):Promise<ViewState>{let ctx=await context();
 // 账号面板或定时器可能来自旧会话，不能将其命令套用到新账号。
 if(['sync','resolve','importGuest','logout','exit','recover'].includes(m.type)&&m.key!==undefined&&m.key!==ctx.key)throw Error('账号已切换，请重新打开账号面板');
 if(['resolve','importGuest'].includes(m.type)&&m.version!==ctx.document.version)throw Error('桌面已在另一标签页更新，请重新打开账号面板后重试');
 // 首次加载先返回本地配置，再恢复同步；普通轮询不反复发起网络请求。
 if(m.type==='load'){if(m.startup||openedKey!==ctx.key){openedKey=ctx.key;if(ctx.session&&!ctx.document.authExpired)schedule(ctx.key);}return view(ctx);}
 // 退出记录仅恢复到原账号及未变化的本地基线；重复恢复已落盘快照是幂等操作。
 if(m.type==='recover'){
  const next=validateDesktop(m.desktop);
  if(JSON.stringify(next)===JSON.stringify(ctx.document.snapshot))return view(ctx);
  if(m.key!==ctx.key||(m.version!==ctx.document.version&&JSON.stringify(validateDesktop(m.baseline))!==JSON.stringify(ctx.document.snapshot)))throw Error('关闭前的设置与当前桌面不同，恢复记录已保留，请先导出');
  ctx.document.backup=validateDesktop(ctx.document.snapshot);markChanges(ctx.document,next);ctx.document.snapshot=next;ctx.document.version++;ctx.document.localSavedAt=new Date().toISOString();
  const result=await persist(ctx);if(ctx.session&&!ctx.document.authExpired)schedule(ctx.key);return result;
 }
 // 关闭前仅提交待同步修改，不等待防抖，也不无故拉取覆盖当前桌面。
 if(m.type==='exit'){clearTimeout(debounce);debounce=undefined;return (ctx.document.dirty||ctx.document.notesSync?.dirty)?synchronize(ctx,undefined,true):view(ctx);}
 if(m.type==='save'||m.type==='import'){if(m.key!==ctx.key||m.version!==ctx.document.version)throw Error('桌面已在另一标签页更新，已保留你的编辑，请刷新后重试');const next=validateDesktop(m.desktop);if(m.type==='import')ctx.document.backup=validateDesktop(ctx.document.snapshot);markChanges(ctx.document,next);ctx.document.snapshot=next;ctx.document.version++;ctx.document.localSavedAt=new Date().toISOString();const result=await persist(ctx);if(m.closing){clearTimeout(debounce);debounce=undefined;return synchronize(ctx,undefined,true);}if(ctx.session&&!ctx.document.authExpired)schedule(ctx.key);return result;}
 // 后台定时补偿和恢复网络不能打断正在等待的编辑防抖；手动同步仍可立即执行。
 if(m.type==='sync'){if(m.automatic&&debounce)return view(ctx);return synchronize(ctx);}
 if(m.type==='resolve'){if(m.key!==ctx.key)throw Error('账号已切换');if(!m.choice)throw Error('请选择保留版本');return synchronize(ctx,m.choice);}
 if(m.type==='login'){const session=await login(m.mode??'password',m.account??'',m.secret??'');await writeStore('session',session);ctx=await context();openedKey=ctx.key;delete ctx.document.authExpired;schedule(ctx.key);return synchronize(ctx);}
 if(m.type==='sendSms'){await sendSms(m.account??'');return view(ctx);}
 if(m.type==='logout'){clearTimeout(debounce);debounce=undefined;if(ctx.session)try{await api('/app/auth/logout',ctx.session.token,{});}catch{/* 离线退出仍清除本地会话。 */}await writeStore('session',null);openedKey='guest';return view(await context());}
 if(m.type==='importGuest'){if(!ctx.session)throw Error('请先登录');const guest=await readStore<LocalDocument>('guest');if(!guest)throw Error('没有可导入的访客桌面');ctx.document.backup=validateDesktop(ctx.document.snapshot);markChanges(ctx.document,guest.snapshot);ctx.document.snapshot=validateDesktop(guest.snapshot);ctx.document.version++;ctx.document.localSavedAt=new Date().toISOString();await persist(ctx);return synchronize(ctx);}
 // 头像属于账号资料：只改调用者自己，成功后同步本地会话，避免下次打开面板又显示旧头像。
 if(m.type==='avatar'){if(!ctx.session)throw Error('请先登录');const value=m.avatar??'';await api('/app/auth/avatar',ctx.session.token,{avatar:value});const profile={...ctx.session.profile,avatar:avatarOf(value)};await writeStore('session',{...ctx.session,profile});return view({...ctx,profile});}
 throw Error('不支持的操作');
}
