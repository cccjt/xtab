/** 网址图标只打开普通网页，省略协议时默认 HTTPS。 */
export function websiteUrl(value){
 const raw=String(value||'').trim();if(!raw||raw.length>300||/[\u0000-\u0020\u007f]/.test(raw))throw Error('请输入有效网址（最多 300 字符）');
 const url=new URL(/^[a-z][a-z\d+.-]*:/i.test(raw)?raw:'https://'+raw);
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!url.hostname)throw Error('只支持不含账号密码的 http / https 网址');return url.href;
}
/** 独立存储限额 256 KiB，禁止原型键、非 JSON 数值和过深对象。 */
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
 check(value);const json=JSON.stringify(value);if(new TextEncoder().encode(json).length>262144)throw Error('组件存储不能超过 256 KiB');return JSON.parse(json);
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
export const SCRIPT_AI_PROMPT=`xTab 自定义脚本组件开发文档

一、概述
自定义脚本组件把一段 JavaScript 运行在独立沙箱中，用 HTML/CSS/JS 绘制一张桌面卡片。一个组件就是一个 JavaScript 文件（最长 50,000 字符），没有单独的 HTML/CSS 文件，也不能引入外部依赖。

二、运行环境
- 独立沙箱 iframe（sandbox="allow-scripts"），与桌面页面跨域隔离，不能访问父页面、桌面数据或账号。
- 安全策略：script-src 'self' 'unsafe-eval'；style-src 'unsafe-inline'；img-src data: blob:；font-src data:；connect-src 'none'；frame-src 'none'；worker-src 'none'。
- 脚本以 "use strict" 执行，不支持顶层 await；异步逻辑请放进 async 函数并 try/catch。
- 初始化必须在 8 秒内完成，否则卡片提示“脚本未完成初始化”。
- 卡片尺寸由用户桌面布局决定并且会变化，root 默认铺满卡片。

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
   读取当前组件独立存储；key 不存在时返回 fallback（默认 null）；返回 JSON 深拷贝，修改返回值不会自动保存。
4) GM_setValue(key: string, value: any): void
   写入当前组件独立存储，value 必须是可 JSON 序列化的数据。
5) GM_deleteValue(key: string): void
   删除当前组件存储中的 key。
6) GM_info: { name: string; preview: boolean; data: any }
   name 是组件名称；preview 表示当前是否在编辑器预览中；data 是组件创建时保存的原始数据（scriptData，默认空对象）。
7) GM_getService(service: string, params?: object): Promise<any>
   组件唯一的网络请求通道，必须 await 并处理 reject。
8) GM_openURL(url: string): void
   在新标签页打开 http/https 链接。

六、本地存储
- 每个组件独立存储，互不影响，并随桌面配置保存、同步。
- 总容量 256 KiB（按 UTF-8 计算），键和值都计入容量；整份桌面快照上限为 1 MiB，请为其他组件留出空间。
- 只支持 JSON 数据：对象、数组、字符串、有限数字、布尔、null；不允许 NaN、Infinity、函数、undefined、Symbol。
- 嵌套不超过 12 层；对象字段不超过 300 个；数组不超过 1000 项。
- 禁止键名：__proto__、prototype、constructor、token、accessToken、refreshToken、password、smsCode、authorization。
- src/url/href/iframeSrc/thumb/bgColor 等字段禁止 javascript:、vbscript:、file: 等执行型地址；data: 只允许 png/jpeg/webp/gif 的 base64 图片。
- 修改后立即调用 GM_setValue 保存；读取时用 GM_getValue('key', 默认值) 兜底。

七、网络请求
- 不能使用 fetch、XMLHttpRequest、WebSocket、EventSource、cookie、localStorage、sessionStorage 直接联网。
- 需要在线数据只能调用 GM_getService(service, params)，返回 Promise。
- 可用 service：weather（天气）、hot（热榜）、sports（赛事）、monitor（服务器监控）、stocks（股票）、rates（汇率）、scenery（风景图）、painting（每日名画）。
- params 只支持这些字段：city、platform、league、symbol、symbols、base、from、to、currency、query、page、id、refresh；值只能是字符串（≤200 字符）、有限数字、布尔值，或字符串数组（≤12 项、每项≤30 字符）。
- 限制：同时最多 2 个请求；1 秒内最多发起 1 次；22 秒超时；编辑器预览（GM_info.preview）中禁止请求。
- 示例：
  try {
    const data = await GM_getService('weather', { city: '成都' });
  } catch (error) {
    // 显示失败状态或稍后重试
  }

八、打开链接
- 只能调用 GM_openURL('https://example.com')。
- 必须在真实的 click 或 keydown 事件处理函数中调用；初始化时自动调用会报错“请点击链接后打开”。
- 编辑器预览中禁止打开；只支持 http/https，不接受 javascript: 等协议。

九、安全与生命周期
- 禁止 eval、new Function、Web Worker、WebAssembly、动态 import 和外部脚本。
- 不要访问 parent/top，也不要尝试与宿主 postMessage 通信；只使用上面的 API。
- 初始化阶段只创建 DOM、读取存储和绑定事件，不要自动弹窗、跳转或请求网络。
- 所有异常都要捕获：同步 try/catch，异步 async/await + try/catch；未捕获的错误会显示“脚本运行出错”。
- 组件关闭或刷新时 iframe 会重建，事件请绑定在 root 内的元素上，不需要手动清理全局事件。

十、布局建议
- #root 设置 height:100%、box-sizing:border-box、overflow:auto。
- 使用 flex、grid、百分比、clamp 自适应；不要写死大块像素尺寸。
- 卡片可能被用户缩小或放大，内容应保持可点击、可滚动。

十一、完整示例
// ==UserScript==
// @name 我的计数器
// @author xTab
// @version 1.0.0
// @description 点击按钮计数并按组件保存
// ==/UserScript==
GM_addStyle('#root{height:100%;box-sizing:border-box;display:grid;place-content:center;text-align:center;background:#eff6ff;color:#183153;font-family:inherit} .card button{border:0;border-radius:12px;padding:10px 18px;background:#1890ff;color:#fff;cursor:pointer} .card strong{font-size:40px;display:block;margin:8px}');
root.innerHTML = '<div class="card"><small>今天又前进了一步</small><strong></strong><button type="button">+ 1</button></div>';
let count = GM_getValue('count', 0);
const number = root.querySelector('strong');
number.textContent = count;
root.querySelector('button').onclick = () => {
  number.textContent = ++count;
  GM_setValue('count', count);
};

十二、常见错误
- 使用 fetch 或外部图片：会被沙箱拦截，改为 GM_getService 或内联 SVG。
- 使用 localStorage：沙箱不可用，改用 GM_getValue / GM_setValue。
- 在初始化时调用 GM_openURL：必须放到 click/keydown 事件处理函数里。
- 忘记处理 Promise 异常：会显示“脚本运行出错”。

使用方式：把本文档复制到 AI 对话框，并在末尾补充你的组件需求，让 AI 输出一个完整脚本。`;
