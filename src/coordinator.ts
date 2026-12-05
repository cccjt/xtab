import {createDesktop,validateDesktop,portableDesktop,type Desktop} from './native-model';
import {readStore,writeStore,withStoreLock} from './storage';
import {api,ApiError,sendSms,login,type Session,type Profile} from './auth';
import {decideSync,type LocalDocument,type Remote} from './sync';
export interface ViewState {key:string;document:LocalDocument;profile:Profile|null}
export type Message={type:'load'|'sync'|'logout'|'sendSms'|'login'|'save'|'import'|'resolve'|'importGuest';key?:string;version?:number;desktop?:Desktop;account?:string;secret?:string;mode?:'password'|'sms';choice?:'local'|'cloud';automatic?:boolean};
let queue:Promise<unknown>=Promise.resolve();let debounce:ReturnType<typeof setTimeout>|undefined;let openedKey:string|undefined;
/** 后台队列与网页跨标签页锁共同保护读取、版本校验和落盘这一完整操作。 */
export function dispatch(message:Message):Promise<ViewState>{const result=queue.then(()=>withStoreLock(()=>handle(message)));queue=result.catch(()=>undefined);return result;}
/** 为访客及每个用户读取独立桌面分区。 */
async function context():Promise<ViewState&{session?:Session}>{const session=await readStore<Session|null>('session');const key=session?'user:'+session.profile.userId:'guest';let document=await readStore<LocalDocument>(key);if(document&&Number(document.snapshot.schemaVersion)===1){await writeStore('legacy:'+key,document);document.snapshot=validateDesktop(document.snapshot);document.version++;document.dirty=true;await writeStore(key,document);}if(!document){document={snapshot:validateDesktop(createDesktop()),version:0,baseRevision:0,dirty:false};await writeStore(key,document);}return {key,document,profile:session?.profile??null,session:session??undefined};}
/** 公开状态不包含令牌。 */
function view(ctx:ViewState):ViewState{return {key:ctx.key,document:ctx.document,profile:ctx.profile};}
/** 标记本地修改并保留版本，标签页之间通过 storage 事件刷新。 */
async function persist(ctx:ViewState):Promise<ViewState>{await writeStore(ctx.key,ctx.document);return view(ctx);}
/** 修改后等待 3 秒再同步，新修改重置计时，只上传最后一次完整设置。 */
function schedule(key:string):void {clearTimeout(debounce);debounce=setTimeout(()=>{debounce=undefined;void dispatch({type:'sync',key}).catch(()=>undefined);},3000);if(globalThis.chrome?.alarms)void chrome.alarms.create('xtab-sync',{periodInMinutes:1});}
/** 检查服务端快照完整性，避免错误接口响应覆盖本地桌面。 */
function remoteValid(value:Remote):Remote {if(!value||!Number.isSafeInteger(value.revision)||value.revision<0||![1,2].includes(value.schemaVersion)||(value.revision>0&&!value.snapshot))throw Error('云端桌面响应无效');if(value.snapshot)value.snapshot=validateDesktop(value.snapshot);return value;}
/** 同步时先检查云端版本；异常只改变状态，保留用户本地数据。 */
async function synchronize(ctx:Awaited<ReturnType<typeof context>>,choice?:'local'|'cloud'):Promise<ViewState>{if(!ctx.session||ctx.document.authExpired)return view(ctx);const d=ctx.document;
 try{const remote=remoteValid(await api<Remote>('/app/xtab/desktop',ctx.session.token));let action=remote.revision===0&&d.baseRevision===0?'push':decideSync(d,remote.revision);
  if(choice){d.backup=validateDesktop(d.snapshot);if(choice==='cloud'&&!remote.snapshot)throw Error('云端尚无桌面，不能替换本地数据');action=choice==='local'?'push':'pull';}
  if(action==='conflict'){d.conflict=remote;d.error='检测到其他设备的修改，请选择要保留的版本';}
  else if(action==='pull'){d.backup=validateDesktop(d.snapshot);d.snapshot=validateDesktop(remote.snapshot);d.version++;d.baseRevision=remote.revision;d.dirty=false;delete d.conflict;delete d.error;d.lastSynced=new Date().toISOString();d.localSavedAt=d.lastSynced;}
  else if(action==='push'){const result=remoteValid(await api<Remote>('/app/xtab/desktop',ctx.session.token,{baseRevision:remote.revision,schemaVersion:2,snapshot:portableDesktop(d.snapshot)}));d.baseRevision=result.revision;d.dirty=false;delete d.conflict;delete d.error;d.lastSynced=new Date().toISOString();}
  else{delete d.error;delete d.conflict;d.lastSynced=new Date().toISOString();}
 }catch(e){if(e instanceof ApiError&&e.status===401)d.authExpired=true;d.error=d.authExpired?'登录已过期，请重新登录':e instanceof Error?e.message:'同步失败';if(e instanceof ApiError&&e.status===409){try{d.conflict=remoteValid(await api<Remote>('/app/xtab/desktop',ctx.session.token));}catch{/* 下次同步重试读取冲突版本。 */}}}
 return persist(ctx);
}
/** 执行限定命令，任何页面传入的账号分区必须与当前会话一致。 */
async function handle(m:Message):Promise<ViewState>{let ctx=await context();
 // 账号面板或定时器可能来自旧会话，不能将其命令套用到新账号。
 if(['sync','resolve','importGuest','logout'].includes(m.type)&&m.key!==undefined&&m.key!==ctx.key)throw Error('账号已切换，请重新打开账号面板');
 if(['resolve','importGuest'].includes(m.type)&&m.version!==ctx.document.version)throw Error('桌面已在另一标签页更新，请重新打开账号面板后重试');
 // 首次加载先返回本地配置，再恢复同步；普通轮询不反复发起网络请求。
 if(m.type==='load'){if(openedKey!==ctx.key){openedKey=ctx.key;if(ctx.session&&!ctx.document.authExpired)schedule(ctx.key);}return view(ctx);}
 if(m.type==='save'||m.type==='import'){if(m.key!==ctx.key||m.version!==ctx.document.version)throw Error('桌面已在另一标签页更新，已保留你的编辑，请刷新后重试');const next=validateDesktop(m.desktop);if(m.type==='import')ctx.document.backup=validateDesktop(ctx.document.snapshot);ctx.document.snapshot=next;ctx.document.version++;ctx.document.dirty=true;ctx.document.localSavedAt=new Date().toISOString();const result=await persist(ctx);if(ctx.session&&!ctx.document.authExpired)schedule(ctx.key);return result;}
 // 后台定时补偿和恢复网络不能打断正在等待的编辑防抖；手动同步仍可立即执行。
 if(m.type==='sync'){if(m.automatic&&debounce)return view(ctx);return synchronize(ctx);}
 if(m.type==='resolve'){if(m.key!==ctx.key)throw Error('账号已切换');if(!m.choice)throw Error('请选择保留版本');return synchronize(ctx,m.choice);}
 if(m.type==='login'){const session=await login(m.mode??'password',m.account??'',m.secret??'');await writeStore('session',session);ctx=await context();openedKey=ctx.key;delete ctx.document.authExpired;schedule(ctx.key);return synchronize(ctx);}
 if(m.type==='sendSms'){await sendSms(m.account??'');return view(ctx);}
 if(m.type==='logout'){clearTimeout(debounce);debounce=undefined;if(ctx.session)try{await api('/app/auth/logout',ctx.session.token,{});}catch{/* 离线退出仍清除本地会话。 */}await writeStore('session',null);openedKey='guest';return view(await context());}
 if(m.type==='importGuest'){if(!ctx.session)throw Error('请先登录');const guest=await readStore<LocalDocument>('guest');if(!guest)throw Error('没有可导入的访客桌面');ctx.document.backup=validateDesktop(ctx.document.snapshot);ctx.document.snapshot=validateDesktop(guest.snapshot);ctx.document.dirty=true;ctx.document.version++;ctx.document.localSavedAt=new Date().toISOString();await persist(ctx);return synchronize(ctx);}
 throw Error('不支持的操作');
}
