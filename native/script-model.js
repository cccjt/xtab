/** 网址图标只打开普通网页，省略协议时默认 HTTPS。 */
export function websiteUrl(value){
 const raw=String(value||'').trim();if(!raw||raw.length>300||/[\u0000-\u0020\u007f]/.test(raw))throw Error('请输入有效网址（最多 300 字符）');
 const url=new URL(/^[a-z][a-z\d+.-]*:/i.test(raw)?raw:'https://'+raw);
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!url.hostname)throw Error('只支持不含账号密码的 http / https 网址');return url.href;
}
/** 独立存储限额 16 KiB，禁止原型键、非 JSON 数值和过深对象。 */
export function widgetStorage(value){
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
 check(value);const json=JSON.stringify(value);if(new TextEncoder().encode(json).length>16384)throw Error('组件存储不能超过 16 KiB');return JSON.parse(json);
}
/** 只接收当前沙箱的已知消息，旧实例及其他窗口不能写入组件。 */
export function scriptMessage(event,source,run){return !!source&&event.source===source&&event.origin==='null'&&event.data?.run===run&&['xtab-script:store','xtab-script:error','xtab-script:ready','xtab-script:context','xtab-script:service','xtab-script:open'].includes(event.data?.type);}
/** 服务名及简单查询字段白名单，不允许脚本指定请求地址或凭据。 */
export function scriptService(value){
 if(!value||!['weather','hot','sports','monitor','stocks','rates','scenery','painting'].includes(value.service))throw Error('不支持此组件服务');
 const params=value.params??{};if(typeof params!=='object'||Array.isArray(params)||JSON.stringify(params).length>2048)throw Error('组件参数无效');
 for(const [key,item] of Object.entries(params)){if(!/^(city|platform|league|symbol|symbols|base|from|to|currency|query|page|id|refresh)$/.test(key))throw Error('不支持此查询字段');if(!(typeof item==='string'&&item.length<=200||typeof item==='number'&&Number.isFinite(item)||typeof item==='boolean'||Array.isArray(item)&&item.length<=12&&item.every(n=>typeof n==='string'&&n.length<=30)))throw Error('组件参数无效');}
 return {service:value.service,params:JSON.parse(JSON.stringify(params))};
}
/** 源码只作为数据保存，由隔离运行页执行。 */
export function scriptSource(value){if(typeof value!=='string'||!value.trim()||value.length>50000)throw Error('请输入脚本，最多 50,000 字符');return value;}
export const SCRIPT_EXAMPLE=`// ==UserScript==
// @name 我的计数器
// ==/UserScript==
// root 是当前卡片容器；数据仅属于当前组件。
GM_addStyle(\`
  #root { height:100%; display:grid; place-content:center; text-align:center;
    background:#eff6ff; color:#183153; font-family:inherit; }
  button { border:0; border-radius:12px; padding:10px 18px;
    background:#1890ff; color:white; cursor:pointer; }
  strong { font-size:40px; display:block; margin:8px; }
\`);
let count = GM_getValue('count', 0);
root.innerHTML = '<small>今天又前进了一步</small><strong></strong><button>+ 1</button>';
const number = root.querySelector('strong');
number.textContent = count;
root.querySelector('button').onclick = () => {
  number.textContent = ++count;
  GM_setValue('count', count);
};`;
