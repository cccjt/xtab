import {claimScriptPoll} from './script-poll-registry.js';
import {createScriptScheduler} from './script-scheduler.js';
import {jsonValue,widgetStorage} from './script-model.js';

const previewRecords=new Map(),hosts=new Set(),snapshotCache=new Map();let watchTimer,backgroundHosts=0;
const service=(name,params)=>window.__XTAB_SERVICE(name,params);
// 同一组件的并发检查共享一次本地存储快照，避免多个宿主同时读取。
function cachedSnapshot(key,load){
 const now=Date.now(),saved=snapshotCache.get(key);
 if(saved&&now-saved.at<2000)return saved.promise;
 const promise=Promise.resolve().then(load);
 snapshotCache.set(key,{at:now,promise});
 // 已删除实例的短时快照不长期驻留；同页最多保留最近 64 份。
 for(const [id,value]of snapshotCache)if(now-value.at>=2000)snapshotCache.delete(id);
 while(snapshotCache.size>64)snapshotCache.delete(snapshotCache.keys().next().value);
 promise.catch(()=>{if(snapshotCache.get(key)?.promise===promise)snapshotCache.delete(key);});
 return promise;
}
function clearSnapshot(component,kind){snapshotCache.delete(component+':'+kind);}
// 所有组件共用一个系统时间调度器，记录存放于独立持久化命名空间。
const scheduler=createScriptScheduler({
 read:id=>id.startsWith('preview:')?Promise.resolve(previewRecords.get(id)):service('scriptSchedule',{action:'get',id}),
 write:async(id,value)=>{if(id.startsWith('preview:'))previewRecords.set(id,value);else await service('scriptSchedule',{action:'set',id,value});},
 onError:(error,id)=>{for(const host of hosts)host.schedulerError(id,error);},
});
// 存储变化集中检查，页面恢复可见或联网后立刻校准本地快照；云端存储不再轮询。
function wake(){scheduler.wake();for(const host of hosts)void host.check({shared:true});}
// 唯一文档变化立即通知存储监听，不重启沙箱或触发配置网络轮询。
if(typeof window!=='undefined')window.addEventListener('xtab:component-state-changed',()=>{snapshotCache.clear();for(const host of hosts)void host.check();});
function scheduleWatch(){clearTimeout(watchTimer);if(hosts.size)watchTimer=setTimeout(()=>{if(backgroundHosts>0||typeof document==='undefined'||!document.hidden)wake();scheduleWatch();},60000);}
if(typeof window!=='undefined'){window.addEventListener('online',wake);window.addEventListener('focus',wake);document.addEventListener('visibilitychange',()=>{if(backgroundHosts>0||!document.hidden)wake();});}
const errorInfo=error=>({error:String(error?.message||error),errorName:error?.name||'Error'});
const named=(name,text)=>Object.assign(Error(text),{name});

/** 每次沙箱运行独立持有 RPC 生命周期，共享宿主调度器而不共享脚本函数。 */
export function createScriptHost({component,storageComponent=component,cacheComponent=component,runId,preview=false,initialStorage={},send,onDetail,onError,call=service,onPage,onRoute,user,readFile,onMedia,background=false,onBackground,onStaticCard,freezeCard=false,onTaskOutput,onNotify}){
 let alive=true,sequence=0,local=widgetStorage(initialStorage),checking=false,checkAgain=false,writing=0,writeQueue=Promise.resolve();
 // 预览配置、正文与历史本地存储各自持有临时副本，不能写入真实文档。
 const previewValues={config:{},notes:{}};
 const previewData=kind=>kind==='config'||kind==='notes'?previewValues[kind]:local;
 let paused=false,pollOperations=0,pollQueue=Promise.resolve();const pausedTasks=new Map();
 // 注册和停止按发送顺序处理，跨页占位等待期间不能提前冻结。
 function queuePoll(work){pollOperations++;const pending=pollQueue.catch(()=>{}).then(()=>{if(!alive)throw named('AbortError','组件已停止');return work();});pollQueue=pending;return pending.finally(()=>{pollOperations--;});}
 // 使用过持续能力的运行实例保守保持 live；失败写入也不能通过休眠丢弃草稿。
 let sustained=false,writeFailed=false;
 const tasks=new Map(),loads=new Map(),network=new Set(),renders=new Map(),subscriptions=new Set(),snapshots=new Map(),subscriptionVersions=new Map(),reconnects=new Set(),pendingWrites=new Set();
 // 卡片与详情顺序接管同一缓存；运行身份仍隔离网络与回执，预览不复用桌面数据。
 const prefix=preview?'preview:'+component+':'+runId+':':'desktop:'+cacheComponent+':';
 const networkPrefix=component+':'+runId+':';
 // 错误展示不改变已完成的存储或调度结果。
 const report=error=>{if(!alive)return;try{Promise.resolve(onError?.(error)).catch(()=>{});}catch{}};
 const ready=preview?Promise.resolve():call('scriptStorage',{component:storageComponent,kind:'local',action:'seed',value:local});ready.catch(report);
 const snapshot=async kind=>preview?{target:kind==='config'||kind==='notes'?kind:'local',values:jsonValue(previewData(kind))}:call('scriptStorage',{component:storageComponent,kind,action:'poll'});
 const changed=(kind,event)=>{if(alive&&!paused&&subscriptions.has(kind))send({type:'xtab-script:storageChange',kind,event});};
 // 本地存储快照按组件隔离检查；云端存储不轮询，只在打开时读取。
 async function check({shared=false}={}){
  if(!alive||paused||!subscriptions.size)return;if(!background&&typeof document!=='undefined'&&document.hidden)return;if(checking||writing){checkAgain=true;return;}checking=true;
  try{await ready;for(const kind of subscriptions){if(kind==='cloud')continue;const version=subscriptionVersions.get(kind);
   try{const next=await (shared&&!preview?cachedSnapshot(storageComponent+':'+kind,()=>snapshot(kind)):snapshot(kind));if(!alive)return;if(writing){checkAgain=true;continue;}if(!subscriptions.has(kind)||subscriptionVersions.get(kind)!==version)continue;
    const previous=snapshots.get(kind);snapshots.set(kind,next);
    if(previous&&next.target!==previous.target||reconnects.has(kind)){reconnects.delete(kind);changed(kind,{key:null,remote:true});continue;}
    if(!previous)continue;
    for(const key of new Set([...Object.keys(previous.values),...Object.keys(next.values)]))if(JSON.stringify(previous.values[key])!==JSON.stringify(next.values[key]))changed(kind,{key,remote:true});
   }catch(error){if(kind==='cloud')reconnects.add(kind);report(error);}
  }}catch(error){report(error);}finally{checking=false;if(checkAgain&&alive){checkAgain=false;void check();}}
 }
 // 业务调用立即交给可信服务绑定账号；只将已提交写入的回执与通知串行化。
 function storage(params){
  if(['subscribe','unsubscribe'].includes(params.action))return storageOperation(params);
  if(!alive)throw named('AbortError','组件已停止');const {kind,action,key}=params;
  if(!['local','cloud','config','notes'].includes(kind))throw Error('存储类型无效');
  if(!['get','set','remove','keys'].includes(action))throw Error('存储操作无效');
  if(action!=='keys'&&typeof key!=='string')throw Error('存储键必须是字符串');
  const value=action==='set'?jsonValue(params.value):undefined,mutating=['set','remove'].includes(action);
  let submitted;
  if(preview){
   const data=previewData(kind);
   if(action==='get')return Promise.resolve(Object.hasOwn(data,key)?jsonValue(data[key]):null);
   if(action==='keys')return Promise.resolve(Object.keys(data));
   const next=Object.fromEntries(Object.entries(data));if(action==='set')Object.defineProperty(next,key,{value,enumerable:true,writable:true,configurable:true});else delete next[key];
   if(kind==='config'||kind==='notes')previewValues[kind]=next;else local=next;
   submitted=Promise.resolve({target:kind==='config'||kind==='notes'?kind:'local'});
  }else{
   const submit=()=>call('scriptStorage',{component:storageComponent,kind,action,key,value,...(mutating?{withTarget:true}:{})});
   submitted=Promise.resolve(submit());
  }
  if(!mutating)return submitted;
  // 后一回执可能先到达；记录实际成功目标，避免前次快照把后次自身写入误报为远端。
  const ownWrite={key,target:null,success:false};pendingWrites.add(ownWrite);
  ownWrite.settled=submitted.then(receipt=>{ownWrite.success=true;ownWrite.target=receipt?.target;},()=>{});
  writing++;const pending=writeQueue.catch(()=>{}).then(()=>storageOperation({kind,action,key,value},submitted)).finally(()=>{pendingWrites.delete(ownWrite);writing--;if(!writing&&checkAgain&&alive){checkAgain=false;void check();}});writeQueue=pending;return pending;
 }
 async function storageOperation(params,submitted){
  // seed 已在创建宿主时先提交；业务目标无需等初始化或旧通知完成后再选择。
  if(!submitted){await ready;if(!alive)throw named('AbortError','组件已停止');}const {kind,action,key}=params;
  if(!['local','cloud','config','notes'].includes(kind))throw Error('存储类型无效');
  // 先记订阅意图；首次读取失败也能由统一检查重试，取消注册仍以版本隔离迟到结果。
  if(action==='subscribe'){const version=(subscriptionVersions.get(kind)||0)+1;subscriptionVersions.set(kind,version);subscriptions.add(kind);
   try{const value=await snapshot(kind);if(!alive||subscriptionVersions.get(kind)!==version)return;snapshots.set(kind,value);return;}
   catch(error){if(alive&&subscriptionVersions.get(kind)===version)reconnects.add(kind);throw error;}
  }
  if(action==='unsubscribe'){subscriptionVersions.set(kind,(subscriptionVersions.get(kind)||0)+1);subscriptions.delete(kind);snapshots.delete(kind);reconnects.delete(kind);return;}
  const receipt=await submitted,writtenTarget=receipt?.target,value=params.value;
  if(!alive)return;
  // 云端存储不再轮询；写入成功只通知当前实例自身，其他设备/标签页在下次打开时读取。
  if(kind==='cloud'){if(subscriptions.has('cloud'))changed('cloud',{key,remote:false});return;}
  clearSnapshot(storageComponent,kind);
  // 本地存储继续保留快照比对与通知，不产生网络请求；云端订阅不因本地写入去请求云端快照。
  for(const watched of subscriptions){if(watched!==kind)continue;const previous=snapshots.get(watched),version=(subscriptionVersions.get(watched)||0)+1;subscriptionVersions.set(watched,version);
   try{const next=await snapshot(watched);if(!alive)break;if(!subscriptions.has(watched)||subscriptionVersions.get(watched)!==version)continue;snapshots.set(watched,next);
    if(previous&&previous.target!==next.target){reconnects.delete(watched);changed(watched,{key:null,remote:true});continue;}
    if(next.target===writtenTarget)changed(watched,{key,remote:false});
    // 同一次快照中的其他键仍属于外部更新，不能随自身基线推进一起吞掉。
    if(previous)for(const changedKey of new Set([...Object.keys(previous.values),...Object.keys(next.values)])){
     if(changedKey===key&&next.target===writtenTarget)continue;
     if(JSON.stringify(previous.values[changedKey])===JSON.stringify(next.values[changedKey]))continue;
     let ownPending=false;
     // 仅排除同键且回执确认成功、目标相同的请求；失败请求不得吞掉真实远端变化。
     for(const pending of pendingWrites){if(pending.key!==changedKey)continue;await pending.settled;if(pending.success&&pending.target===next.target)ownPending=true;}
     if(!ownPending)changed(watched,{key:changedKey,remote:true});
    }
   }catch(error){report(error);
    if(alive&&(watched!=='cloud'||preview)&&subscriptions.has(watched)&&subscriptionVersions.get(watched)===version&&previous?.target===writtenTarget){
     const values=Object.fromEntries(Object.entries(previous.values));if(action==='set')Object.defineProperty(values,key,{value,enumerable:true,writable:true,configurable:true});else delete values[key];
     snapshots.set(watched,{target:writtenTarget,values});changed(watched,{key,remote:false});
    }
   }
  }
  // 本地存储按组件隔离；其他组件不会因本次写入改变，只唤醒同一组件的其他宿主。
  for(const host of hosts)if(host!==hostApi&&host.component===storageComponent)void host.check({shared:true});
 }
/** 桌面侧栏共享的账号资料：展示字段与组件调用自有后端所需的会话令牌。 */
function sharedUser(){
 try{
  // 自有桌面直接提供当前账号资料，不依赖旧 iframe 的 localStorage 镜像。
  if(typeof window!=='undefined'&&typeof window.__XTAB_USER==='function')return window.__XTAB_USER();
  const raw=globalThis.localStorage?.getItem('userInfo');if(!raw)return null;
  const value=JSON.parse(raw);if(!value||typeof value._id!=='string'||!value._id)return null;
  return {
   id:value._id.slice(0,64),
   name:String(value.nickname||'云创未来用户').slice(0,40),
   avatar:typeof value.avatar==='string'&&/^data:image\//.test(value.avatar)?value.avatar.slice(0,300000):'',
   token:'',
  };
 }catch{return null}
}

// 宿主级暂停：详情实例接管期间停掉卡片的轮询任务与存储检查，关闭详情后按原参数恢复。
 async function registerPoll(params){
  const taskId=params.taskId;if(typeof taskId!=='string'||tasks.has(taskId)||pausedTasks.has(taskId))throw Error('任务标识无效');
  if(tasks.size||pausedTasks.size)throw Error('每个组件只能注册一个 GM_poll 任务，请先 stop 旧任务');
  if(typeof params.key!=='string'||!params.key.trim()||!Number.isFinite(params.interval)||params.interval<=0||!Number.isFinite(params.retryInterval??params.interval)||(params.retryInterval??params.interval)<=0)throw Error('GM_poll 参数无效');
  // 可信宿主再次限制周期，不能依赖沙箱传入值。
  params={...params,interval:Math.max(3600000,params.interval),retryInterval:Math.max(3600000,params.retryInterval??params.interval)};
  if(paused){pausedTasks.set(taskId,{taskId,key:params.key,interval:params.interval,retryInterval:params.retryInterval});return;}
  const release=await claimScriptPoll(prefix,params.key);
  if(!alive){await release();throw named('AbortError','组件已停止');}
  if(paused){await release();pausedTasks.set(taskId,params);return;}
  const cacheId=prefix+JSON.stringify(params.key),scheduleId=cacheId+':run:'+runId;
  let task;try{task=scheduler.register(scheduleId,{cacheId,key:params.key,interval:params.interval,retryInterval:params.retryInterval,
   load:({signal})=>new Promise((resolve,reject)=>{
    const callId=String(++sequence),cancel=()=>{loads.delete(callId);send({type:'xtab-script:pollAbort',taskId,callId});reject(named('AbortError','任务已停止'));};
    signal.addEventListener('abort',cancel,{once:true});loads.set(callId,{resolve,reject,cleanup:()=>signal.removeEventListener('abort',cancel)});send({type:'xtab-script:pollLoad',taskId,callId});
   }),
   onData:(data,info)=>{if(alive&&!paused)send({type:'xtab-script:pollData',taskId,data,info});},
   onError:error=>{if(alive&&!paused)send({type:'xtab-script:pollError',taskId,...errorInfo(error)});},
  });}catch(error){await release();throw error;}tasks.set(taskId,{task,release,cacheId:scheduleId,params:{taskId,key:params.key,interval:params.interval,retryInterval:params.retryInterval}});
 }
 function pause(){if(!alive||paused)return;paused=true;for(const [taskId,entry]of tasks){entry.task.stop();void entry.release();pausedTasks.set(taskId,entry.params);}tasks.clear();}
 function resume(){if(!alive||!paused)return;paused=false;const pending=[...pausedTasks];pausedTasks.clear();for(const [,params]of pending)void queuePoll(()=>registerPoll(params)).catch(report);void check();}
async function handle(id,name,params={}){
 if(!alive)throw named('AbortError','组件已停止');
 if(name==='storage'){try{return await storage(params);}catch(error){if(['set','remove'].includes(params.action))writeFailed=true;throw error;}}
 if(name==='staticCard'){if(background||typeof onStaticCard!=='function')throw Error('静态声明仅支持卡片视图');return onStaticCard(params);}
 // 商城自动预览不可读取真实账号或弹出账号面板；正式实例仍按当前会话处理。
 if(name==='user')return preview?null:typeof user==='function'?user():sharedUser();
 if(name==='location')return preview?{status:'unavailable',source:'ip',city:null}:call('location');
 if(name==='account'){if(!preview)window.__XTAB_OPEN?.('account');return;}
 if(name==='detail')return typeof onDetail==='function'?onDetail(params.view,params):Promise.reject(Error('当前环境不支持详情弹窗'));
 if(name==='notify'){if(typeof onNotify!=='function')throw Error('当前环境不支持桌面提醒');return onNotify(params);}
 if(name==='background'){if(typeof onBackground!=='function')throw Error('当前环境不支持后台运行');return onBackground(params);}
 if(name==='taskOutput'){if(preview||!background||typeof onTaskOutput!=='function')throw Error('任务文件输出仅支持扩展后台上下文');return onTaskOutput(params);}
 // 默认卡片不能借媒体保持常驻；播放必须发生在已打开的详情或独立页。
 if(name==='media'){if(freezeCard)throw Error('静态卡片不运行媒体，请在详情或独立页播放');sustained=true;if(typeof onMedia!=='function')throw Error('当前环境不支持媒体播放');return onMedia(params);}
 // 自动预览不能跳出当前页面，也不能借用浏览器已登录接口的凭据。
 if(preview&&(name==='page'||name==='route'))throw Error('预览不支持打开组件页面');
 if(name==='page'){if(typeof onPage!=='function')throw Error('当前环境不支持组件页面');return onPage(params);}
 if(name==='route'){if(typeof onRoute!=='function')throw Error('当前环境不支持页面路由');return onRoute(params);}
 // 插件包资源按相对路径读取；缓存缺失时由宿主给出明确错误。
 if(name==='file'){if(typeof readFile!=='function')throw Error('当前组件没有资源包');return readFile(params);}
  if(name==='fetch'){
   if(preview)params={...params,options:{...params.options,credentials:'omit'}};
   const requestKey=networkPrefix+id;network.add(requestKey);
   try{return await call('scriptFetch',{...params,requestKey});}finally{network.delete(requestKey);}
  }
  if(name==='render'){
   if(preview)throw Error('预览不支持页面渲染');
   const requestKey=networkPrefix+'render:'+id;renders.set(id,requestKey);
   try{return await call('scriptRender',{...params,requestKey});}finally{renders.delete(id);}
  }
  if(name!=='poll')throw Error('不支持此脚本服务');
  if(params.action==='register')return queuePoll(()=>registerPoll(params));
  if(params.action==='stop')return queuePoll(async()=>{
   if(pausedTasks.delete(params.taskId))return;
   const stopped=tasks.get(params.taskId);if(!stopped)return;stopped.task.stop();tasks.delete(params.taskId);await stopped.release();
  });
  const current=tasks.get(params.taskId);
  if(!current)throw named('AbortError',pausedTasks.has(params.taskId)?'组件已暂停':'任务已停止');
  if(params.action==='refresh')return current.task.refresh({force:params.force===true});
  throw Error('调度操作无效');
 }
 const hostApi={component:storageComponent,handle,check,pause,resume,
  // 写入屏障只等待本地保存；轮询/网络仍忙时由调用者保留运行实例。
  async waitForIdle(){await writeQueue;if(writeFailed)throw Error('存在未成功保存的数据');},
  canSleep(){return alive&&!pollOperations&&!sustained&&!writeFailed&&!writing&&!network.size&&!renders.size&&!loads.size&&[...tasks.values()].every(entry=>!scheduler.describe(entry.cacheId)?.busy);},
  getWakeSchedule(){const list=[...tasks.values()].map(entry=>scheduler.describe(entry.cacheId)).filter(Boolean);const deadlines=list.map(info=>info.nextRunAt).filter(Number.isFinite),retries=list.map(info=>info.retryInterval).filter(Number.isFinite);return{nextRunAt:deadlines.length?Math.min(...deadlines):null,retryInterval:retries.length?Math.min(...retries):null};},
  schedulerError(id,error){if(id.startsWith(prefix))report(error);},
  cancel(id){if(renders.has(id)){const requestKey=renders.get(id);renders.delete(id);void call('scriptRender',{action:'abort',requestKey}).catch(()=>{});return;}void call('scriptFetch',{action:'abort',requestKey:networkPrefix+id}).catch(()=>{});},
  // 校验失败必须拒绝对应请求，不能先移除 pending 再让异常逃出桥接层。
  result(value){const task=loads.get(value?.callId);if(!task)return;loads.delete(value.callId);task.cleanup();try{value.error?task.reject(named(value.errorName||'Error',value.error)):task.resolve(jsonValue(value.data));}catch(error){task.reject(error);}},
  // 独立页切换路由后主动通知沙箱，组件用 GM_onRouteChange 更新界面。
  route(value){if(alive)send({type:'xtab-script:route',route:String(value||'')});},
  stop(){if(!alive)return;alive=false;if(background)backgroundHosts=Math.max(0,backgroundHosts-1);paused=false;pausedTasks.clear();for(const {task,release}of tasks.values()){task.stop();void release();}tasks.clear();for(const pending of loads.values()){pending.cleanup();pending.reject(named('AbortError','组件已停止'));}loads.clear();for(const requestKey of network)void call('scriptFetch',{action:'abort',requestKey}).catch(()=>{});for(const requestKey of renders.values())void call('scriptRender',{action:'abort',requestKey}).catch(()=>{});renders.clear();subscriptions.clear();hosts.delete(hostApi);if(preview)for(const key of previewRecords.keys())if(key.startsWith(prefix))previewRecords.delete(key);scheduleWatch();},
 };
 hosts.add(hostApi);if(background)backgroundHosts++;scheduleWatch();return hostApi;
}
