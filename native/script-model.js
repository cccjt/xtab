/** 网址仅接受浏览器可打开的 HTTP(S) 协议。 */
export function websiteUrl(value){
 const raw=String(value||'').trim();if(!raw||/[\u0000-\u0020\u007f]/.test(raw))throw Error('请输入有效网址');
 const url=new URL(/^[a-z][a-z\d+.-]*:/i.test(raw)?raw:'https://'+raw);
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!url.hostname)throw Error('只支持不含账号密码的 http / https 网址');return url.href;
}
/** 静态 Web 应用相对接口解析基点：只接受不带账号密码的完整 HTTP(S) 地址。 */
export function webBaseUrl(value){
 const raw=String(value||'').trim();if(!raw||/[\u0000-\u0020\u007f]/.test(raw))throw Error('@web-base 不能为空');
 let url;try{url=new URL(raw)}catch{throw Error('@web-base 必须是有效的 HTTP 或 HTTPS 地址')}
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!url.hostname)throw Error('@web-base 只支持不含账号密码的 HTTP 或 HTTPS 地址');
 if(!url.pathname.endsWith('/'))url.pathname+='/';url.search='';url.hash='';return url.href;
}
/** 校验普通 JSON，不截断内容，不把用户数据中的字段当作宿主配置。 */
export function jsonValue(value){
 const active=new Set();
 function check(item){
  if(item===null||typeof item==='string'||typeof item==='boolean'||typeof item==='number'&&Number.isFinite(item))return;
  if(!item||typeof item!=='object'||active.has(item))throw Error('只支持无循环引用的普通 JSON 数据');
  const proto=Object.getPrototypeOf(item);if(!Array.isArray(item)&&proto!==null&&proto?.constructor?.name!=='Object')throw Error('只支持普通 JSON 对象');
  active.add(item);
  for(const descriptor of Object.values(Object.getOwnPropertyDescriptors(item))){if(!descriptor.enumerable)continue;if(!Object.hasOwn(descriptor,'value'))throw Error('JSON 不能包含访问器');check(descriptor.value);}
  if(Array.isArray(item))for(let i=0;i<item.length;i++)if(!Object.hasOwn(item,i))throw Error('JSON 数组不能包含空项');
  active.delete(item);
 }
 check(value);return JSON.parse(JSON.stringify(value));
}
export function widgetStorage(value){if(!value||typeof value!=='object'||Array.isArray(value))throw Error('组件存储必须为对象');return jsonValue(value);}
export const SCRIPT_CATEGORIES=['效率','生活','资讯','工具','开发','娱乐'];
// 仅识别开头完整的注释块；结束行不吞掉正文空白，便于原样保留脚本。
const SCRIPT_HEADER=/^(\s*\/\/[^\S\r\n]*==UserScript==[^\S\r\n]*\r?\n)([\s\S]*?)(^\/\/[^\S\r\n]*==\/UserScript==[^\S\r\n]*(?=\r?$))/m;
/** 编辑时允许空值和未完成的字段，严格校验仍交给预览与保存。 */
export function scriptHeaderFields(value){
 const match=SCRIPT_HEADER.exec(value);if(!match||match.index!==0)return null;
 const fields={};
 for(const line of match[2].split(/\r?\n/)){
  const field=/^\s*\/\/[^\S\r\n]*@([\w-]+)(?:[^\S\r\n]+(.*))?$/.exec(line);
  if(field&&['name','description','category','size','sizes'].includes(field[1])&&!Object.hasOwn(fields,field[1]))fields[field[1]]=(field[2]||'').trim();
 }
 return fields;
}
/** 宽松解析 @sizes：逗号或空格分隔，忽略非法项并去重，最多 9 个。 */
export function scriptSizes(value){
 const list=[];
 for(const part of String(value||'').split(/[\s,]+/)){
  const size=part.trim().toLowerCase();
  if(!/^[1-9]x[1-9]$/.test(size)||list.includes(size))continue;
  if(list.length>=9)break;
  list.push(size);
 }
 return list;
}
/** 表单只改对应头部行，保留其他指令、换行风格和全部正文。 */
export function updateScriptHeader(value,changes){
 const match=SCRIPT_HEADER.exec(value);if(!match||match.index!==0)return value;
 const newline=match[1].endsWith('\r\n')?'\r\n':'\n';
 let header=match[2];
 for(const key of ['name','description','category','size','sizes']){
  if(!Object.hasOwn(changes,key))continue;
  const text=String(changes[key]??'').replace(/[\r\n\u2028\u2029]+/g,' ');
  const pattern=new RegExp('^([\\t ]*//[\\t ]*@'+key+')(?=[\\t \\r\\n]|$)[^\\r\\n]*','gm');
  let found=false;
  header=header.replace(pattern,(_line,prefix)=>{found=true;return prefix+' '+text;});
  if(!found)header+='// @'+key+' '+text+newline;
 }
 return match[1]+header+match[3]+value.slice(match[0].length);
}
// 网页匹配规则与浏览器 match pattern 同语义，只放行 http、https 与通配 scheme。
const PAGE_RUN_AT={'document-start':'document_start','document-end':'document_end','document-idle':'document_idle'};
const PAGE_PATTERN=/^(\*|https?):\/\/([^/]*)(\/.*)$/i;
const PAGE_HOST=/^(\*|\*\.[a-z\d-]+(?:\.[a-z\d-]+)*|[a-z\d-]+(?:\.[a-z\d-]+)*)$/i;
const PAGE_MATCH_LIMIT=32;
/** 校验单条匹配规则；非法规则在保存时报错，运行时按普通组件处理。 */
function pageMatchPattern(value){
 const text=String(value||'').trim();
 if(text==='<all_urls>')return true;
 const parts=PAGE_PATTERN.exec(text);
 return !!parts&&PAGE_HOST.test(parts[2])&&!/\s/.test(parts[3]);
}
/** 元信息只从源码首部提取，保证保存、预览和运行使用相同名称。 */
export function scriptMetadata(value){
 if(typeof value!=='string')throw Error('请输入脚本');
 const match=/^\s*\/\/\s*==UserScript==\s*\r?\n([\s\S]*?)^\/\/\s*==\/UserScript==\s*$/m.exec(value);
 if(!match||match.index!==0)throw Error('脚本开头必须包含完整头部');
 const fields=new Map(),matches=[],excludes=[];
 for(const line of match[1].split(/\r?\n/)){
  if(!line.trim())continue;
  if(!/^\s*\/\//.test(line))throw Error('头部每行必须使用 // 注释');
  const field=/^\s*\/\/\s*@([\w-]+)(?:\s+(.*))?$/.exec(line);if(!field)continue;
  const [,key,text='']=field;const current=text.trim();
  // 匹配规则可以多行声明；其余字段仍只允许出现一次。
  if(key==='match'||key==='exclude'){
   if(!current)throw Error('@'+key+' 不能为空');
   if(!pageMatchPattern(current))throw Error('@'+key+' 格式无效：'+current);
   const list=key==='match'?matches:excludes;if(!list.includes(current))list.push(current);
   if(list.length>PAGE_MATCH_LIMIT)throw Error('@'+key+' 最多填写 '+PAGE_MATCH_LIMIT+' 条');
   continue;
  }
  if(!['name','description','version','author','require','category','size','sizes','run-at','background','backgroundAutoStart','runtime','web-base'].includes(key))continue;
  if(fields.has(key))throw Error('头部字段重复：@'+key);fields.set(key,current);
 }
 if(!fields.has('name')||!fields.has('description'))throw Error('头部必须填写 @name 和 @description');
 if(fields.has('require')&&fields.get('require')!=='vue3')throw Error('@require 支持 vue3');
 if(fields.has('run-at')&&!PAGE_RUN_AT[fields.get('run-at')])throw Error('@run-at 仅支持 document-start、document-end 或 document-idle');
 if(fields.has('category')&&!SCRIPT_CATEGORIES.includes(fields.get('category')))throw Error('@category 请选择效率、生活、资讯、工具、开发或娱乐');
 if(fields.has('size')&&!/^[1-9]x[1-9]$/.test(fields.get('size')))throw Error('@size 请填写行x列，宽高均为 1-9，例如 1x2 表示宽 2、高 1');
 if(fields.has('sizes')){
  const parts=fields.get('sizes').split(/[\s,]+/).filter(Boolean);
  if(!parts.length)throw Error('@sizes 不能为空');
  if(parts.length>9)throw Error('@sizes 最多声明 9 个尺寸');
  const seen=new Set();
  for(const part of parts){
   const size=part.toLowerCase();
   if(!/^[1-9]x[1-9]$/.test(size))throw Error('@sizes 请填写行x列，宽高均为 1-9，用逗号或空格分隔');
   if(seen.has(size))throw Error('@sizes 包含重复尺寸：'+size);
   seen.add(size);
  }
 }
 // 后台入口与组件共用源码；仅声明存在性，避免作者误以为能填写第二个文件路径。
 if(fields.has('background')&&!['','true','self'].includes(fields.get('background')))throw Error('@background 仅需声明，可省略值或填写 true/self，后台与组件共用同一份源码');
 if(fields.has('backgroundAutoStart')){
  if(!fields.has('background'))throw Error('@backgroundAutoStart 需要同时声明 @background');
  if(!['true','false'].includes(fields.get('backgroundAutoStart')))throw Error('@backgroundAutoStart 只支持 true 或 false');
 }
 // 静态 Web 应用包只在独立沙箱加载包内构建产物，不执行 main.js 占位正文，也不支持脚本组件能力。
 if(fields.has('runtime')&&fields.get('runtime')!=='webapp')throw Error('@runtime 仅支持 webapp');
 if(fields.has('web-base')&&!fields.has('runtime'))throw Error('@web-base 需要同时声明 @runtime webapp');
 const webBase=fields.has('web-base')?webBaseUrl(fields.get('web-base')):'';
 return {name:fields.get('name'),description:fields.get('description'),version:fields.get('version')||'',author:fields.get('author')||'',vue:fields.has('require'),matches,excludes,runAt:PAGE_RUN_AT[fields.get('run-at')]||'document_idle',extensionOnly:matches.length>0,...(fields.has('category')?{category:fields.get('category')}:{}),...(fields.has('size')?{size:fields.get('size')}:{}),...(fields.has('sizes')?{sizes:scriptSizes(fields.get('sizes'))}:{}),...(fields.has('background')?{background:true}:{}),...(fields.get('backgroundAutoStart')==='true'?{backgroundAutoStart:true}:{}),...(fields.has('runtime')?{runtime:'webapp'}:{}),...(webBase?{webBase}:{})};
}
/** 带匹配规则的插件只能在扩展里运行；解析失败按普通桌面组件处理，不阻断渲染。 */
export function scriptPageCapable(value){try{return scriptMetadata(value).extensionOnly;}catch{return false;}}
export function scriptSource(value){scriptMetadata(value);return value;}
/** 运行 ID 和窗口来源防止旧实例继续调用宿主。 */
// 绘制/快照消息与 RPC 共用来源和运行代次校验，旧 iframe 不能接管新卡片。
export function scriptMessage(event,source,run){return !!source&&event.source===source&&event.origin==='null'&&event.data?.run===run&&['xtab-script:debug','xtab-script:error','xtab-script:ready','xtab-script:viewPainted','xtab-script:staticCapture','xtab-script:context','xtab-script:service','xtab-script:cancel','xtab-script:open','xtab-script:aggregate','xtab-script:pollResult','xtab-script:disposed','xtab-script:escape','xtab-script:surfaces','xtab-script:card','xtab-script:gesture','xtab-script:detailCloseGuard','xtab-script:detailCloseResult','xtab-script:backgroundReply','xtab-script:backgroundBroadcast','xtab-script:pageMessage'].includes(event.data?.type);}
/** 使用浏览器 Fetch 的校验，开放 HTTP、鉴权头与浏览器支持的请求正文。 */
export function scriptFetch(value){
 const url=new URL(value?.url);if(!['http:','https:'].includes(url.protocol))throw Error('GM_fetch 只支持 HTTP/HTTPS');
 const options=value?.options??{};const request=new Request(url,options);
 return {url:request.url,method:request.method,headers:Object.fromEntries(request.headers),body:options.body};
}
export function scriptCloud(value){
 const action=value?.action;if(!['get','set','remove','keys','poll'].includes(action))throw Error('不支持此存储操作');
 const key=action==='keys'||action==='poll'?'':value.key;if(typeof key!=='string')throw Error('存储键必须是字符串');
 return action==='set'?{action,key,value:jsonValue(value.value)}:{action,key};
}
export function scriptRequest(value){
 if(!value||typeof value!=='object')throw Error('组件请求无效');
 if(value.service==='fetch')return {service:'fetch',params:scriptFetch(value.params)};
 if(value.service==='storage')return {service:'storage',params:scriptCloud(value.params)};
 throw Error('不支持此组件服务');
}
export const SCRIPT_EXAMPLE=`// ==UserScript==
// @name 我的计数器
// @description 点击按钮记录次数，业务数据仅保存在本机
// ==/UserScript==
GM_addStyle(\`#root{height:100%;display:grid;place-content:center;text-align:center;overflow:auto}button{font:inherit;padding:.6em}strong{font-size:2em}\`);
root.innerHTML='<strong>…</strong><button disabled>+ 1</button><small role="status"></small>';
const number=root.querySelector('strong'),button=root.querySelector('button'),status=root.querySelector('small');
let count=0;
async function initialize(){try{const saved=await GM_storage.getItem('count');count=Number.isFinite(saved)?saved:0;number.textContent=count;}catch(error){status.textContent=error.message;}finally{button.disabled=false;}}
button.onclick=async()=>{button.disabled=true;try{await GM_storage.setItem('count',count+1);number.textContent=++count;status.textContent='';}catch(error){status.textContent=error.message;}finally{button.disabled=false;}};
void initialize();`;
// 构建时由开发文档生成，编辑器与公开文档共用唯一规范。
export const SCRIPT_DOC_URL='https://xtab.ycwlsoft.com/site/widget-doc.html';
export const SCRIPT_AI_PROMPT=`帮我开发 xTab 自定义组件，开发文档地址是：${SCRIPT_DOC_URL}\n需要关闭 xTab 标签页后继续运行的无界面任务，在头部声明 @background（另可加 @backgroundAutoStart true，由用户开启自动启动），同一源码用 GM_info.view === 'background' 区分后台入口，界面用 GM_backgroundConnect() 连接，后台用 GM_onBackgroundMessage / GM_backgroundBroadcast / GM_onBackgroundStop；需要可见页面、音频或画中画时改用 GM_openPage 独立页（view === 'page'）并用 GM_pagePostMessage / GM_onPageMessage 跨页面通信。注意：未登录用户脚本只保存在当前浏览器，已登录用户会保存在云端。卡片和详情是独立沙箱，各自从 GM_info.view 初始化，不共享内存；需要保留的设置通过存储 API 保存，临时传递数据可用 GM_openDetail(options, data) 的 data，详情通过 GM_info.detailData 读取，关闭时 GM_closeDetail(data) 或 GM_setDetailData(data) 回传，卡片用 GM_onDetailClose(callback) 接收，不写入存储。详情可用 GM_openDetail({fullscreen:true}) 打开即铺满标签页；详情标题栏默认隐藏（header 默认 false），组件须在详情内提供 GM_closeDetail() 关闭入口，需要宿主标题栏时显式传 header:true；支持 title、showOpenPage/showFullscreen/showClose、mask/maskBlur/maskColor、background/color/border/shadow、padding、minWidth/minHeight/maxWidth/maxHeight、align/offset、draggable、animation、lockScroll、restoreFocus；title 自定义标题，showClose:false 隐藏标题栏关闭按钮，mask:false 隐藏遮罩，maskBlur:false 取消遮罩模糊，draggable:true 允许拖动标题栏移动弹窗；closeOnBackdrop/closeOnEsc 默认 false（点击遮罩与 Esc 不关闭），传 true 可启用点击遮罩或 Esc 关闭；运行中用 GM_setDetailOptions() 局部调整。动态内容优先 width:"90%",height:"88%"，resizable:true 启用右下角拖拽缩放，普通窗口受视口安全边距限制。需要把详情显示为独立窗口时，卡片可调用 GM_openDetailForm('pip' | 'popup' | 'dialog', options?, data?) 打开画中画、独立浮出窗口或普通页内弹窗，view 仍为 'detail'、关闭回传同 GM_openDetail，仅 Chromium 扩展支持且不支持或被拦截时回退页内弹窗。普通/无标题/全屏模板见 https://xtab.ycwlsoft.com/dev/xtab-ai.html#widget-runtime 。通用 AI 桥接先读取 browser.capabilities，再按 browserId、tabId、itemId 使用 widget.detail.open/close/update 和 widget.runtime.status；日志与网络用 browser.events。直接打开宿主不执行组件点击处理函数，仍须单独验证真实入口。编辑器 xtab-debug 会话可用 desktop.attach，编辑器预览不能代替桌面运行。需要账号信息时用 GM_user()，未登录可调用 GM_openAccount()。`;
