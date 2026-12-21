// 通用任务运行时：只依赖后台消息、业务存储和宿主输出能力，不包含组件业务或网络接口。
const KEY='__xtab_tasks_v1',PROTOCOL='xtab:task',LIMIT=100,CHUNK=98304;
const active=t=>['staging','pending','running','cancelling'].includes(t.status);
const abortError=()=>Object.assign(Error('任务已取消'),{name:'AbortError'});
function json(value,limit=65536){
 const visit=(v,seen=new Set())=>{if(v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v))return;if(!v||typeof v!=='object'||seen.has(v)||!Array.isArray(v)&&Object.getPrototypeOf(v)!==Object.prototype)throw Error('任务数据必须是普通 JSON');seen.add(v);for(const item of Object.values(v))visit(item,seen);seen.delete(v);};
 visit(value);const raw=JSON.stringify(value);if(new TextEncoder().encode(raw).length>limit)throw Error('任务数据超出大小上限');return JSON.parse(raw);
}
export function createTaskRuntime(env){
 const worker=env.view==='background',handlers=new Map(),listeners=new Set(),jobs=new Map();
 let tasks=[],port,connecting,running=false,disposed=false,serial=0,persistQueue=Promise.resolve(),persistTimer,revision=0;
 const session=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
 const ready=worker?env.storage.getItem(KEY).then(saved=>{tasks=(Array.isArray(saved)?saved:[]).slice(-LIMIT).map(t=>({...t,...active(t)?{status:'error',error:'后台已停止，请重新提交任务'}:{}}));}):Promise.resolve();
 // 保留消息封装余量，按实际 UTF-8 字节裁剪终态历史；活动作业不得因历史膨胀而丢失。
 const snapshot=()=>{for(;;){try{return json(tasks,240*1024);}catch(error){const index=tasks.findIndex(t=>!active(t));if(index<0)throw error;tasks.splice(index,1);}}};
 const persist=()=>{const data=snapshot();persistQueue=persistQueue.catch(()=>{}).then(()=>env.storage.setItem(KEY,data));return persistQueue;};
 function accept(value){if(disposed||!Array.isArray(value?.tasks))return;if(value.session===port?.taskSession&&value.revision<port?.taskRevision)return;if(port){port.taskSession=value.session;port.taskRevision=value.revision;}tasks=value.tasks;for(const fn of listeners){try{fn(snapshot());}catch{}}}
 function changed(){revision++;const value={session,revision,tasks:snapshot()};for(const fn of listeners){try{fn(value.tasks);}catch{}}env.broadcast?.({type:PROTOCOL,value});clearTimeout(persistTimer);persistTimer=setTimeout(()=>{if(!disposed)void persist().catch(()=>{});},150);}
 async function connect(start=false){
  if(disposed)throw abortError();if(worker)throw Error('后台不能连接自身');
  if(port&&(!start||port.state==='running'))return port;
  if(connecting){await connecting;return start&&port.state!=='running'?connect(true):port;}
  connecting=(async()=>{const p=await env.connect({start});if(disposed){p.close();throw abortError();}port?.close();port=p;p.onMessage(msg=>{if(msg?.type===PROTOCOL)accept(msg.value);});return p;})();
  try{return await connecting;}finally{connecting=null;}
 }
 async function post(action,params={},start=false){const p=await connect(start);return p.postMessage({type:PROTOCOL,action,...params});}
 function update(task,patch){Object.assign(task,patch,{updatedAt:Date.now()});changed();}
 async function execute(){
  if(running||disposed)return;running=true;
  try{for(;;){const task=tasks.find(t=>t.status==='pending'&&jobs.get(t.id)?.committed);if(!task||disposed)break;const job=jobs.get(task.id);if(!job){update(task,{status:'error',error:'任务输入已失效'});continue;}
   job.controller=new AbortController();update(task,{status:'running'});
   try{
    const result=await handlers.get(task.type)({data:job.data,files:job.files,signal:job.controller.signal,
     report(progress){if(job.controller.signal.aborted)throw abortError();const value=json(progress,512);if(!value||typeof value!=='object'||Array.isArray(value))throw Error('任务进度无效');for(const key of ['loaded','total'])if(value[key]!==undefined&&(!Number.isFinite(value[key])||value[key]<0))throw Error('任务进度无效');update(task,{progress:value});},
     async publish(blob,filename){if(job.controller.signal.aborted)throw abortError();if(!(blob instanceof Blob))throw Error('任务文件结果必须是 Blob');await env.output({blob,filename});},
    });
    if(job.controller.signal.aborted)throw abortError();update(task,{status:'success',result:json(result===undefined?null:result,1024)});
   }catch(error){update(task,{status:job.controller.signal.aborted?'cancelled':'error',error:String(error?.message||error).slice(0,180)});}
   finally{jobs.delete(task.id);await persist().catch(()=>{});}
  }}finally{running=false;}
 }
 async function handle(msg){
  if(msg?.type!==PROTOCOL)return;await ready;if(disposed)throw abortError();
  if(msg.action==='list')return {session,revision,tasks:snapshot()};
  if(msg.action==='begin'){
   if(!handlers.has(msg.taskType))throw Error('未注册此任务类型');
   const data=json(msg.data),metadata=json(msg.metadata||{},512),specs=msg.files;
   if(!Array.isArray(specs)||specs.length>200||specs.some(f=>!f||typeof f.name!=='string'||f.name.length>240||!Number.isSafeInteger(f.size)||f.size<0||typeof f.mime!=='string'||f.mime.length>200))throw Error('任务文件信息无效');
   if(typeof msg.label!=='string'||msg.label.length>80)throw Error('任务标题无效');
   while(tasks.length>=LIMIT){const index=tasks.findIndex(t=>!active(t));if(index<0)throw Error('后台任务队列已满');tasks.splice(index,1);}
   const id=session+'-'+(++serial),now=Date.now(),task={id,type:msg.taskType,label:msg.label,metadata,status:'staging',progress:null,result:null,error:'',createdAt:now,updatedAt:now};
   const job={data,specs,parts:specs.map(()=>[]),sizes:specs.map(()=>0),files:[],timer:setTimeout(()=>{if(task.status==='staging'){jobs.delete(id);update(task,{status:'error',error:'任务文件交接超时'});}},600000)};
   tasks.push(task);jobs.set(id,job);changed();return id;
  }
  const task=tasks.find(t=>t.id===msg.id),job=jobs.get(msg.id);if(!task)throw Error('任务不存在');
  if(msg.action==='cancel'){
   if(!active(task))return null;
   if(job?.controller){job.controller.abort();update(task,{status:'cancelling'});}
   else{clearTimeout(job?.timer);jobs.delete(task.id);update(task,{status:'cancelled'});}
   return null;
  }
  if(!job||task.status!=='staging')throw Error('任务不在文件交接阶段');
  if(msg.action==='chunk'){
   if(!Number.isInteger(msg.index)||!job.specs[msg.index]||msg.offset!==job.sizes[msg.index]||typeof msg.data!=='string'||msg.data.length>131072)throw Error('任务分块顺序或大小无效');
   const bytes=Uint8Array.from(atob(msg.data),c=>c.charCodeAt(0));if(job.sizes[msg.index]+bytes.length>job.specs[msg.index].size)throw Error('任务文件超出声明大小');job.parts[msg.index].push(new Blob([bytes]));job.sizes[msg.index]+=bytes.length;return null;
  }
  if(msg.action==='commit'){
   if(job.specs.some((f,i)=>job.sizes[i]!==f.size))throw Error('任务文件尚未交接完整');
   clearTimeout(job.timer);job.files=job.specs.map((f,i)=>new File(job.parts[i],f.name,{type:f.mime,lastModified:f.modified||0}));job.parts=[];
   update(task,{status:'pending'});await persist();job.committed=true;void execute();return task.id;
  }
  throw Error('未知任务操作');
 }
 if(worker)env.onMessage(handle);
 const offState=worker?undefined:env.onState?.(value=>{
  if(value.state==='running')void api.list().catch(()=>{});
  if(value.state==='stopped'){tasks=tasks.map(t=>active(t)?{...t,status:'error',error:value.error||'后台已停止，请重新提交任务'}:t);for(const fn of listeners){try{fn(snapshot());}catch{}}}
 });
 ready.catch(()=>{});
 const api={
  register(type,handler){if(!worker)throw Error('任务处理器只能在后台注册');if(typeof type!=='string'||!/^[a-zA-Z0-9:_-]{1,64}$/.test(type)||typeof handler!=='function')throw Error('任务处理器无效');if(handlers.has(type))throw Error('任务类型已注册');handlers.set(type,handler);},
  async submit(type,data={},options={}){
   if(worker)throw Error('请在组件界面提交任务');const files=options.files||[];if(!Array.isArray(files)||files.some(f=>!(f instanceof Blob)))throw Error('任务附件必须是文件');
   const id=await post('begin',{taskType:type,data:json(data),label:String(options.label||type).slice(0,80),metadata:json(options.metadata||{},512),files:files.map(f=>({name:f.name||'文件',size:f.size,mime:f.type,modified:f.lastModified||0}))},true);
   try{for(let i=0;i<files.length;i++)for(let offset=0;offset<files[i].size;offset+=CHUNK){
    if(disposed)throw abortError();const bytes=new Uint8Array(await files[i].slice(offset,offset+CHUNK).arrayBuffer());let raw='';for(let n=0;n<bytes.length;n+=8192)raw+=String.fromCharCode(...bytes.subarray(n,n+8192));await post('chunk',{id,index:i,offset,data:btoa(raw)});
   }await post('commit',{id});return id;}catch(error){await post('cancel',{id}).catch(()=>{});throw error;}
  },
  async list(){if(worker){await ready;return snapshot();}const p=await connect();if(p.state==='running'){const value=await post('list');accept(value);return snapshot();}const saved=await env.storage.getItem(KEY);tasks=(Array.isArray(saved)?saved:[]).map(t=>active(t)?{...t,status:'error',error:'后台已停止，请重新提交任务'}:t);return snapshot();},
  onChange(callback){if(typeof callback!=='function')throw Error('任务监听无效');listeners.add(callback);if(!worker)void connect(false).catch(()=>{});return()=>listeners.delete(callback);},
  async cancel(id){return worker?handle({type:PROTOCOL,action:'cancel',id}):post('cancel',{id});},
  dispose(){disposed=true;clearTimeout(persistTimer);for(const job of jobs.values()){clearTimeout(job.timer);job.controller?.abort();}listeners.clear();port?.close();offState?.();},
 };
 return api;
}
