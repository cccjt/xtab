/** 网址图标只打开普通网页，省略协议时默认 HTTPS。 */
export function websiteUrl(value){
 const raw=String(value||'').trim();if(!raw||raw.length>300||/[\u0000-\u0020\u007f]/.test(raw))throw Error('请输入有效网址（最多 300 字符）');
 const url=new URL(/^[a-z][a-z\d+.-]*:/i.test(raw)?raw:'https://'+raw);
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!url.hostname)throw Error('只支持不含账号密码的 http / https 网址');return url.href;
}
/** 独立存储限额 1 MiB，禁止原型键、非 JSON 数值和过深对象。 */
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
 check(value);const json=JSON.stringify(value);if(new TextEncoder().encode(json).length>1048576)throw Error('组件存储不能超过 1 MiB');return JSON.parse(json);
}
/** 只接收当前沙箱的已知消息，旧实例及其他窗口不能写入组件。 */
export function scriptMessage(event,source,run){return !!source&&event.source===source&&event.origin==='null'&&event.data?.run===run&&['xtab-script:store','xtab-script:error','xtab-script:ready','xtab-script:context','xtab-script:service','xtab-script:open'].includes(event.data?.type);}
/** 脚本网络请求只允许 HTTPS 公网地址、有限方法与文本请求头，地址和凭据由宿主复核。 */
export function scriptFetch(value){
 const raw=typeof value?.url==='string'?value.url.trim():'';
 if(!raw||raw.length>2000||/[\u0000-\u0020\u007f]/.test(raw))throw Error('请输入有效的 HTTPS 请求地址');
 let url;try{url=new URL(raw);}catch{throw Error('请输入有效的 HTTPS 请求地址');}
 if(url.protocol!=='https:'||url.username||url.password||!url.hostname)throw Error('GM_fetch 只支持 HTTPS 地址');
 const options=value?.options??{};
 if(!options||typeof options!=='object'||Array.isArray(options))throw Error('请求选项无效');
 const method=String(options.method||'GET').toUpperCase();
 if(!['GET','POST','PUT','PATCH','DELETE','HEAD'].includes(method))throw Error('不支持此请求方法');
 const headers=options.headers??{};
 if(!headers||typeof headers!=='object'||Array.isArray(headers))throw Error('请求头无效');
 const entries=Object.entries(headers);if(entries.length>10)throw Error('请求头过多');
 const safe={};
 for(const [name,item] of entries){
  if(!/^(?:accept|content-type|accept-language)$/i.test(name))throw Error('不支持此请求头');
  if(typeof item!=='string'||item.length>500||/[\r\n]/.test(item))throw Error('请求头无效');
  safe[name]=item;
 }
 let body=options.body;
 if(body!==undefined){
  if(typeof body!=='string'||body.length>262144)throw Error('请求正文必须是 256 KiB 以内的字符串');
  if(method==='GET'||method==='HEAD')throw Error(method+' 请求不能包含正文');
 }
 return {url:url.href,method,headers:safe,body};
}
/** 云端存储参数：只允许四种动作、128 字符键和 50 MiB 以内的 JSON 值。 */
export function scriptCloud(value){
 const action=value?.action;
 if(!['get','set','remove','keys'].includes(action))throw Error('不支持此云存储操作');
 let key='';
 if(action!=='keys'){
  key=value?.key;
  if(typeof key!=='string'||!key||key.length>128||/[\u0000-\u001f\u007f]/.test(key))throw Error('云存储键无效');
  if(/^(?:__proto__|prototype|constructor)$/i.test(key))throw Error('不支持此云存储键');
 }
 if(action!=='set')return {action,key};
 if(!Object.hasOwn(value,'value'))throw Error('云存储值无效');
 let data;try{data=JSON.parse(JSON.stringify(value.value));}catch{throw Error('云存储只支持 JSON 数据');}
 if(new TextEncoder().encode(JSON.stringify(data)).length>52428800)throw Error('云存储不能超过 50 MiB');
 return {action,key,value:data};
}
/** 脚本只可发起网络请求和云端存储，固定业务服务名单已移除。 */
export function scriptRequest(value){
 if(!value||typeof value!=='object')throw Error('组件请求无效');
 if(value.service==='fetch')return {service:'fetch',params:scriptFetch(value.params)};
 if(value.service==='cloud')return {service:'cloud',params:scriptCloud(value.params)};
 throw Error('不支持此组件服务');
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
export const SCRIPT_AI_PROMPT=`xTab 自定义脚本组件开发文档
在线文档（可提供给 AI）：https://www.ycwlsoft.com/products/xtab-widget-doc

一、概述
自定义脚本组件把一段 JavaScript 运行在独立沙箱中，用 HTML/CSS/JS 绘制一张桌面卡片。一个组件就是一个 JavaScript 文件（最长 50,000 字符），没有单独的 HTML/CSS 文件，也不能引入外部依赖。

二、运行环境
- 独立沙箱 iframe（sandbox="allow-scripts"），与桌面页面跨域隔离，不能访问父页面、桌面数据或账号。
- 安全策略：script-src 'self' 'unsafe-eval'；style-src 'unsafe-inline'；img-src data: blob:；font-src data:；connect-src 'none'；frame-src 'none'；worker-src 'none'。
- 脚本以 "use strict" 执行，不支持顶层 await；异步逻辑请放进 async 函数并 try/catch。
- 初始化必须在 8 秒内完成，否则卡片提示“脚本未完成初始化”。
- 卡片尺寸由用户桌面布局决定并且会变化，root 默认铺满卡片。
- 沙箱本身不能直接联网，也不能使用 localStorage；网络与云端数据必须使用 GM_fetch 和 GM_cloudStorage。

三、脚本头部规范
脚本开头建议写 UserScript 注释头，方便识别和维护；引擎只把它当注释，不会执行：
// ==UserScript==
// @name 每日喝水
// @author 你的名字
// @version 1.0.0
// @description 记录每天喝水次数，按天重置
// ==/UserScript==
可用字段：@name（必填，组件名称）、@author、@version、@description；其他字段可以写，但当前不生效。头部之后直接写代码。

四、CSS / HTML / JS 写在哪里
- JS：全部写在脚本主体中。
- CSS：写在 GM_addStyle('...') 的字符串里，一次调用可以写多条规则；也可以使用元素内联 style。选择器请以 #root 或自定义类名开头，避免互相影响。
- HTML：用 root.innerHTML = '...' 或 document.createElement 创建，挂到 root 内；不要写 <html>、<head>、<body>，不要创建 iframe、script 标签。
- 图片只能使用内联 SVG、data:image/png|jpeg|webp|gif;base64 或 blob；不能引用远程图片、字体或样式文件。

五、全局 API
1) root: HTMLElement
   卡片根容器（<main id="root">），宽高默认 100%。
2) GM_addStyle(css: string): HTMLStyleElement
   把 CSS 插入沙箱文档 head，返回 style 元素。示例：GM_addStyle('#root{height:100%}');
3) GM_getValue(key: string, fallback?: any): any
   读取当前组件本地存储；key 不存在时返回 fallback（默认 null）；返回 JSON 深拷贝，修改返回值不会自动保存。
4) GM_setValue(key: string, value: any): void
   写入当前组件本地存储，value 必须是可 JSON 序列化的数据。
5) GM_deleteValue(key: string): void
   删除当前组件本地存储中的 key。
6) GM_info: { name: string; preview: boolean; data: any }
   name 是组件名称；preview 表示当前是否在编辑器预览中；data 是组件创建时保存的原始数据（scriptData，默认空对象）。
7) GM_fetch(url: string, options?: object): Promise<GMResponse>
   经 xTab 服务端代理发起 HTTPS 请求，必须 await 并处理 reject；详细限制见第七节。
8) GM_cloudStorage: 云端键值存储
   getItem(key: string): Promise<any | null>
   setItem(key: string, value: any): Promise<void>
   removeItem(key: string): Promise<void>
   keys(): Promise<string[]>
   只有登录用户可用，数据按“登录用户 + 当前组件”隔离；详细限制见第八节。
9) GM_openURL(url: string): void
   在新标签页打开 http/https 链接。

六、本地存储
- 每个组件独立存储，互不影响，并随桌面配置保存、同步。
- 总容量 1 MiB（按 UTF-8 计算），键和值都计入容量；整份桌面快照上限为 4 MiB，请为其他组件留出空间。
- 只支持 JSON 数据：对象、数组、字符串、有限数字、布尔、null；不允许 NaN、Infinity、函数、undefined、Symbol。
- 嵌套不超过 12 层；对象字段不超过 300 个；数组不超过 1000 项。
- 禁止键名：__proto__、prototype、constructor、token、accessToken、refreshToken、password、smsCode、authorization。
- src/url/href/iframeSrc/thumb/bgColor 等字段禁止 javascript:、vbscript:、file: 等执行型地址；data: 只允许 png/jpeg/webp/gif 的 base64 图片。
- 修改后立即调用 GM_setValue 保存；读取时用 GM_getValue('key', 默认值) 兜底。

七、网络请求（GM_fetch）
- 不能直接使用 fetch、XMLHttpRequest、WebSocket、EventSource、cookie 联网；统一使用 GM_fetch。
- GM_fetch 由 xTab 服务端代理发出，需要登录账号；未登录会抛出“请先登录账号后再使用 GM_fetch”。
- 只支持 HTTPS 公网地址，不支持 http、localhost、内网或保留地址。
- method 只支持 GET、POST、PUT、PATCH、DELETE、HEAD；GET 和 HEAD 不能包含正文。
- options.headers 只支持 Accept、Content-Type、Accept-Language，值不超过 500 字符；不能传 Cookie、Authorization、Host 等请求头。
- options.body 必须是字符串，最多 256 KiB。
- 请求 20 秒超时；不自动跟随 3xx 跳转；响应正文最多 5 MiB。
- 编辑器预览（GM_info.preview）中禁止发起 GM_fetch，应改用示例数据或静态占位。
- 返回对象：
  status: number（HTTP 状态码）
  ok: boolean（2xx 为 true）
  headers: object（content-type、cache-control、last-modified、etag、location）
  text(): Promise<string>（文本正文）
  json(): Promise<any>（解析 JSON）
  base64(): Promise<string>（二进制正文的 Base64）
- 示例：
  try {
    const res = await GM_fetch('https://api.example.com/data?city=chengdu', {
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) throw Error('HTTP ' + res.status);
    const data = await res.json();
    root.textContent = JSON.stringify(data);
  } catch (error) {
    root.textContent = '加载失败，请稍后重试';
  }
- 不要在初始化时高频请求；组件刷新或用户操作时再取数，并处理失败状态。

八、云端存储（GM_cloudStorage）
- 只有登录用户可用；未登录会抛出“请先登录账号后再使用云端存储”。
- 数据按“登录用户 + 当前组件实例”隔离，其他组件和其他账号读不到。
- 单组件总容量 50 MiB（按 UTF-8 计算），键和值都计入容量。
- 只支持 JSON 数据：对象、数组、字符串、有限数字、布尔、null；不能存函数、undefined、Symbol、NaN、Infinity。
- 键为 1–128 字符，不含控制字符；禁止 __proto__、prototype、constructor。
- 嵌套不超过 32 层；单个对象字段或数组项目不超过 10,000。
- 四个方法都返回 Promise，必须 await；编辑器预览（GM_info.preview）中禁止使用。
- 同一键在多台设备同时写入时以最后一次保存为准；需要合并的数据请先 getItem 再 setItem。
- 示例：
  try {
    const favorites = (await GM_cloudStorage.getItem('favorites')) || [];
    favorites.push({ title: '新条目', at: Date.now() });
    await GM_cloudStorage.setItem('favorites', favorites);
    const keys = await GM_cloudStorage.keys();
    root.textContent = '已保存 ' + favorites.length + ' 条，键：' + keys.join('、');
  } catch (error) {
    root.textContent = error.message;
  }
- 云端存储适合收藏、跨设备偏好和小型 JSON；图片、音视频等大文件不要放云端。

九、打开链接
- 只能调用 GM_openURL('https://example.com')。
- 必须在真实的 click 或 keydown 事件处理函数中调用；初始化时自动调用会报错“请点击链接后打开”。
- 编辑器预览中禁止打开；只支持 http/https，不接受 javascript: 等协议。

十、安全与生命周期
- 禁止 eval、new Function、Web Worker、WebAssembly、动态 import 和外部脚本。
- 不要访问 parent/top，也不要尝试与宿主 postMessage 通信；只使用上面的 API。
- 初始化阶段只创建 DOM、读取本地存储和绑定事件，不要自动弹窗、跳转、请求网络或读写云端。
- 所有异常都要捕获：同步 try/catch，异步 async/await + try/catch；未捕获的错误会显示“脚本运行出错”。
- 组件关闭或刷新时 iframe 会重建，事件请绑定在 root 内的元素上，不需要手动清理全局事件。

十一、布局建议
- #root 设置 height:100%、box-sizing:border-box、overflow:auto。
- 使用 flex、grid、百分比、clamp 自适应；不要写死大块像素尺寸。
- 卡片可能被用户缩小或放大，内容应保持可点击、可滚动。

十二、完整示例
// ==UserScript==
// @name 每日一句
// @author xTab
// @version 1.0.0
// @description 读取公开接口，并把收藏保存到云端
// ==/UserScript==
GM_addStyle('#root{height:100%;box-sizing:border-box;display:flex;flex-direction:column;gap:10px;padding:16px;background:#f7f9fb;color:#26323d;font-family:inherit} #root p{flex:1;margin:0;line-height:1.6;overflow:auto} #root button{border:0;border-radius:10px;padding:8px 12px;background:#1890ff;color:#fff;cursor:pointer} #root small{color:#71808f}');
root.innerHTML = '<p>正在加载...</p><button type="button">收藏</button><small></small>';
let quote = '';
async function load() {
  try {
    const res = await GM_fetch('https://api.example.com/quote', {
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) throw Error('HTTP ' + res.status);
    const data = await res.json();
    quote = String(data.text || '').slice(0, 500);
    root.querySelector('p').textContent = quote || '暂无内容';
  } catch (error) {
    root.querySelector('p').textContent = '加载失败，请稍后重试';
  }
}
root.querySelector('button').onclick = async () => {
  if (!quote) return;
  try {
    const favorites = (await GM_cloudStorage.getItem('favorites')) || [];
    favorites.push({ text: quote, at: Date.now() });
    await GM_cloudStorage.setItem('favorites', favorites);
    root.querySelector('small').textContent = '已收藏 ' + favorites.length + ' 条';
  } catch (error) {
    root.querySelector('small').textContent = error.message;
  }
};
load();

十三、常见错误
- 直接使用 fetch 或 XMLHttpRequest：沙箱会拦截，改用 GM_fetch。
- 使用 localStorage：沙箱不可用，改用 GM_getValue / GM_setValue；跨设备数据用 GM_cloudStorage。
- GM_fetch 请求 http、localhost 或内网地址：只支持 HTTPS 公网地址。
- 未登录调用 GM_fetch 或 GM_cloudStorage：会抛出错误，请先登录账号。
- 忘记 await GM_cloudStorage 的方法：会拿到 Promise 而不是数据。
- 在初始化时调用 GM_openURL：必须放到 click/keydown 事件处理函数里。
- 忘记处理 Promise 异常：会显示“脚本运行出错”。

使用方式：把本文档复制到 AI 对话框，并在末尾补充你的组件需求，让 AI 输出一个完整脚本。`;
