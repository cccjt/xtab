// 此文件只在无同源权限的 sandbox 页面执行，不导入桌面模块或账号资料。
(()=>{
 // 与宿主执行同一存储验证，UTF-8 容量和内容错误同步抛给编辑器。
function widgetStorage(value){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('组件存储必须为对象');
 // 与桌面快照的通用字段规则保持兼容，拒绝后保留旧存储。
 function check(item,key='',depth=0){
  if(depth>12)throw Error('组件存储层级过深');
  if(typeof item==='string'){
   if(/^(?:src|url|href|iframeSrc|thumb|bgColor)$/i.test(key)&&/^\s*(?:javascript|vbscript|file):/i.test(item.replace(/[\u0000-\u0020\u007f]/g,'')))throw Error('禁止执行型网址');
   if(/^(?:src|url|href|iframeSrc|thumb)$/i.test(key)&&/^\s*data:/i.test(item)&&!/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(item))throw Error('不支持此数据地址');
   if(key==='content'&&/<\s*(?:script|iframe|object|embed)|\son\w+\s*=|javascript\s*:/i.test(item))throw Error('存储内容不符合桌面规则');return;
  }
  if(item===null||typeof item==='boolean'||typeof item==='number'&&Number.isFinite(item))return;
  if(Array.isArray(item)){if(item.length>1000)throw Error('组件存储项目过多');item.forEach(entry=>check(entry,key,depth+1));return;}
  if(typeof item!=='object')throw Error('只支持 JSON 存储');
  const entries=Object.entries(item);if(entries.length>300)throw Error('组件存储字段过多');
  for(const [field,entry] of entries){if(/^(?:__proto__|prototype|constructor|token|accessToken|refreshToken|password|smsCode|authorization)$/i.test(field))throw Error('存储不能包含凭据或危险字段');check(entry,field,depth+1);}
 }
 check(value);const json=JSON.stringify(value);if(new TextEncoder().encode(json).length>1048576)throw Error('组件存储不能超过 1 MiB');return JSON.parse(json);
}

 let started=false,run='',data={};
 const requests=new Map();let nextRequest=0,gestureUntil=0;
 const send=(type,value)=>parent.postMessage({type:'xtab-script:'+type,run,value},'*');
 const error=reason=>send('error',String(reason?.message||reason||'脚本运行失败').slice(0,500));
 window.addEventListener('error',event=>error(event.error||event.message));
 window.addEventListener('unhandledrejection',event=>error(event.reason));
 // 框架转发右键位置，桌面仍可调整脚本卡片比例与删除。
 document.addEventListener('contextmenu',event=>{event.preventDefault();send('context',{x:event.clientX,y:event.clientY});});
 // 只有实际点击或键盘操作能请求打开网页，阻止初始化脚本自动弹出窗口。
 for(const type of ['click','keydown'])document.addEventListener(type,event=>{if(event.isTrusted)gestureUntil=Date.now()+500;},true);
 window.addEventListener('message',async event=>{
  if(event.source===parent&&event.data?.type==='xtab-script:serviceResult'&&event.data.run===run){const task=requests.get(event.data.id);if(task){clearTimeout(task.timer);requests.delete(event.data.id);if(event.data.error)task.reject(Error(event.data.error));else task.resolve(event.data.value);}return;}
  if(started||event.source!==parent||event.data?.type!=='xtab-script:init')return;
  started=true;run=event.data.run;data=widgetStorage(event.data.storage||{});
  const clone=value=>JSON.parse(JSON.stringify(value));
  // 持久化请求仅回传本组件数据，由可信外层再次验证限额与字段。
  const set=(key,value)=>{if(['__proto__','constructor','prototype'].includes(String(key)))throw Error('不支持此存储键');const next=widgetStorage({...data,[key]:clone(value)});data=next;send('store',data);};
  const get=(key,fallback=null)=>Object.hasOwn(data,key)?clone(data[key]):fallback;
  const del=key=>{delete data[key];send('store',data);};
  const style=css=>{const node=document.createElement('style');node.textContent=String(css);document.head.append(node);return node;};
  try{
   if(typeof event.data.code!=='string'||event.data.code.length>50000)throw Error('脚本源码无效');
   // 初始数据仅属于当前组件；独立复制后交给脚本，修改不会回写迁移原件。
   const info=Object.freeze({name:String(event.data.name||''),preview:event.data.preview===true,data:clone(event.data.initialData||{})});
   // 所有请求共用递增编号；脚本可并发发起，不再限制同时请求数量。
   const request=(service,params,timeout)=>new Promise((resolve,reject)=>{const id=String(++nextRequest),timer=setTimeout(()=>{
 requests.delete(id);reject(Error(service==='fetch'?'网络请求超时':'云端存储请求超时'));},timeout);requests.set(id,{resolve,reject,timer});send('service',{id,service,params});});
   // 网络请求统一经服务端代理，沙箱自身仍不允许直连或读取宿主凭据。
   const fetch=(url,options={})=>request('fetch',{url,options},32000).then(result=>{
    const response=result&&typeof result==='object'?result:{};
    if(!Number.isInteger(response.status))throw Error('网络响应无效');
    const body=typeof response.body==='string'?response.body:'',encoding=response.encoding==='base64'?'base64':'text';
    return Object.freeze({status:response.status,ok:response.ok===true,
     headers:Object.freeze(response.headers&&typeof response.headers==='object'&&!Array.isArray(response.headers)?{...response.headers}:{}),
     text:async()=>encoding==='text'?body:'',
     json:async()=>{if(encoding!=='text')throw Error('响应不是文本');return JSON.parse(body);},
     base64:async()=>encoding==='base64'?body:''});
   });
   // 云端存储按当前组件隔离；组件标识由宿主补充，脚本不能指定其他组件。
   const cloudStorage=Object.freeze({
    getItem:key=>request('cloud',{action:'get',key},60000).then(result=>result&&typeof result==='object'&&Object.hasOwn(result,'value')?result.value:null),
    setItem:(key,value)=>request('cloud',{action:'set',key,value},120000).then(()=>undefined),
    removeItem:key=>request('cloud',{action:'remove',key},30000).then(()=>undefined),
    keys:()=>request('cloud',{action:'keys'},30000).then(result=>Array.isArray(result?.keys)?result.keys.map(String):[])
   });
   const open=href=>{if(Date.now()>gestureUntil)throw Error('请点击链接后打开');gestureUntil=0;send('open',String(href));};
   const execute=new Function('root','GM_addStyle','GM_getValue','GM_setValue','GM_deleteValue','GM_info','GM_fetch','GM_cloudStorage','GM_openURL','"use strict";\n'+event.data.code);
   await execute(document.getElementById('root'),style,get,set,del,info,fetch,cloudStorage,open);send('ready');
  }catch(reason){error(reason);}
 });
})();
