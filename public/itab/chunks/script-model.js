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

/** 复制给 AI 的完整开发规范：说明运行边界、CSS/JS/HTML 位置与全部 UserScript API。 */
export const SCRIPT_AI_PROMPT=`你是 xTab 新标签页「自定义脚本组件」的开发助手。请根据我在末尾给出的需求，生成一个完整、可直接粘贴运行的单文件 JavaScript 脚本。

一、运行环境
1. 脚本在独立沙箱 iframe（/sandbox/widget.html）中执行，document/window 属于沙箱，不能访问桌面或父页面，也不要尝试与父页面通信。
2. 只有一个输入框，所有代码都写在一个 JavaScript 脚本里，最长 50,000 字符；脚本需在 8 秒内完成初始化，否则界面会提示“脚本未完成初始化”。
3. 沙箱禁止外部网络与资源：不能使用 fetch、XMLHttpRequest、WebSocket、cookie、localStorage、sessionStorage、外部 script、iframe、远程图片或外部字体。图片只能使用内联 SVG、data:image/png|jpeg|webp|gif;base64 或 blob。需要在线数据时只能调用 GM_getService。
4. 卡片尺寸由用户桌面设置决定，会变化；root 默认铺满卡片，布局必须自适应。禁止写死大块像素宽高，推荐使用 100%、flex、grid、minmax、clamp。
5. 代码以 "use strict" 执行，不支持顶层 await；异步初始化请使用 async 函数并在内部 try/catch。

二、CSS / JS / HTML 写在哪里
- JS：直接写在脚本主体中，这是编辑器唯一接收的内容。
- CSS：全部写在 GM_addStyle('...') 的字符串里，一次调用可包含多条规则；也可以使用元素内联 style，但推荐统一放 GM_addStyle。选择器请以 #root 或自定义类名开头。
- HTML：通过 root.innerHTML = '...' 或 document.createElement 创建，并挂到 root 内；不要写 <html>、<head>、<body>，不要创建 iframe/script 标签。
- 没有单独的 HTML/CSS 文件，也没有资源上传目录；不要输出构建步骤或 npm 依赖。

三、可用 API（全局变量，直接调用）
1) root: HTMLElement —— 当前卡片根容器（<main id="root">），宽高默认 100%。
2) GM_addStyle(css: string): HTMLStyleElement —— 把 CSS 注入沙箱文档 head，返回 style 元素。
3) GM_getValue(key: string, fallback?: any): any —— 读取当前组件独立存储；key 不存在时返回 fallback（默认 null）；返回 JSON 深拷贝。
4) GM_setValue(key: string, value: any): void —— 写入独立存储。value 必须是可 JSON 序列化的数据：整个存储不超过 16 KiB；嵌套不超过 12 层；对象字段不超过 300 个；数组不超过 1000 项；不允许 NaN、Infinity、函数、undefined、Symbol；禁止键名 __proto__、prototype、constructor、token、accessToken、refreshToken、password、smsCode、authorization；src/url/href/iframeSrc/thumb/bgColor 等字段禁止 javascript:、vbscript:、file: 地址，data: 只允许 png/jpeg/webp/gif 的 base64 图片。
5) GM_deleteValue(key: string): void —— 删除独立存储中的 key。
6) GM_info: { name: string; preview: boolean; data: any } —— 只读信息：name 是组件名称；preview 表示当前是否在编辑器预览中；data 是组件创建时的原始数据（scriptData，默认空对象）。
7) GM_getService(service: string, params?: object): Promise<any> —— 通过宿主请求自有服务数据，必须 await 并处理 reject。
   可用 service：weather（天气）、hot（热榜）、sports（赛事）、monitor（服务器监控）、stocks（股票）、rates（汇率）、scenery（风景图）、painting（每日名画）。
   params 只允许这些字段：city、platform、league、symbol、symbols、base、from、to、currency、query、page、id、refresh；值只能是字符串（≤200 字符）、有限数字、布尔值，或字符串数组（≤12 项、每项≤30 字符）。
   限制：同时最多 2 个请求；宿主 1 秒内最多接受 1 次请求；22 秒超时；GM_info.preview 为 true 时禁止请求。
8) GM_openURL(url: string): void —— 在新标签页打开 http/https 链接。只能在真实的 click 或 keydown 事件处理函数中调用；脚本初始化时自动调用会报错“请点击链接后打开”；预览模式禁止打开。

四、必须遵守
- 不要使用 eval、new Function、Web Worker、WebAssembly、外部脚本或动态 import。
- 事件监听只绑定在 root 内的元素上；初始化阶段只创建 DOM 和读取存储，不要自动弹窗、跳转或发起网络请求。
- 所有持久化状态都用 GM_getValue / GM_setValue，禁止依赖 localStorage。
- 必须处理异常：同步代码用 try/catch，异步代码用 async/await + try/catch，避免出现“脚本运行出错”。
- 代码要真实可运行、完整无省略，不要伪代码、不要“其余同上”、不要只给片段。
- 添加简洁的中文注释，说明关键逻辑。

五、推荐骨架（可按需求替换）
GM_addStyle('#root{height:100%;box-sizing:border-box;overflow:auto;display:flex;align-items:center;justify-content:center;padding:8px} .card{padding:12px;border-radius:12px;background:#fff;color:#222;box-shadow:0 2px 10px #0001}');
root.innerHTML = '<div class="card"><h3></h3><button type="button">点击 +1</button></div>';
const saved = GM_getValue('state', { count: 0 });
const title = root.querySelector('h3');
title.textContent = GM_info.name;
root.querySelector('button').addEventListener('click', () => {
  saved.count += 1;
  title.textContent = GM_info.name + '：' + saved.count;
  GM_setValue('state', saved);
});

六、输出要求
只输出一个完整的 JavaScript 代码块（从第一行注释到最后一个字符），包含全部 HTML、CSS（GM_addStyle）和业务逻辑；不要输出 HTML/CSS 文件、解释、安装步骤或多余文字。

我的需求：
【在这里填写你要的组件需求】`;
