// 无同源权限的独立沙箱：宿主只接受带当前运行 ID 的 RPC，不向脚本暴露账号令牌。
(()=>{
 let started=false,disposed=false,run='',serial=0,view='card',route='',gestureUntil=0,previousFocus,layout={size:'2x2',theme:'light'};
 // 后台上下文：组件界面通过端口收发消息，后台入口通过单次消息钩子处理请求。
 const MESSAGE_LIMIT=256*1024;
 let backgroundHandlers=new Set(),backgroundStopListeners=new Set(),backgroundMessageListeners=new Set(),backgroundStateListeners=new Set(),backgroundPorts=new Set(),backgroundState='stopped',backgroundError='',backgroundStartedAt=0;
 // 移动端模拟下沙箱 iframe 的内部视口可能小于元素尺寸；启动即上报实际视口，宿主据此放大画布。
 try{parent.postMessage({type:'xtab-script:boot',value:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio}},'*')}catch{}
 // 缓存读取期间即可准备内置依赖；初始化复用任务，加载完成前不执行组件。
 let vueTask;
 function prepareVue(){return vueTask||=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='./vue.global.prod.js';script.onload=resolve;script.onerror=()=>reject(Error('内置 Vue 加载失败'));document.head.append(script);});}
 const layoutListeners=new Set();
 let widgetUI;
 function getWidgetUI(){
  if(disposed)throw abort();
  if(view==='background')throw Error('后台上下文不支持 UI 组件库');
  if(!widgetUI){
   if(!globalThis.XtabWidgetUI?.createWidgetUI)throw Error('内置 UI 组件库加载失败');
   widgetUI=globalThis.XtabWidgetUI.createWidgetUI({theme:layout.theme,vue:window.Vue});
   disposers.add(()=>widgetUI.dispose());
   layoutListeners.add(next=>widgetUI.setTheme(next.theme));
  }
  return widgetUI;
 }
 const uiMessage=(...args)=>getWidgetUI().message(...args);
 for(const type of ['success','error','warning','info'])uiMessage[type]=(...args)=>getWidgetUI().message[type](...args);
 const uiAPI=Object.freeze({register(){return getWidgetUI().register();},enhance(container){return getWidgetUI().enhance(container);},install(app){return getWidgetUI().install(app,window.Vue);},message:Object.freeze(uiMessage),notification(...args){return getWidgetUI().notification(...args);},loading(...args){return getWidgetUI().loading(...args);}});
 // 仅接收宿主提供的布局值，不向脚本暴露桌面 DOM 或用户配置。
 function readLayout(value){
  const size=/^[1-9]\d{0,2}x[1-9]\d{0,2}$/.test(value?.size)?value.size:'2x2',match=/^([1-9]\d{0,2})x([1-9]\d{0,2})$/.exec(size);
  const next={size,theme:value?.theme==='dark'?'dark':'light',rows:match?Number(match[1]):2,columns:match?Number(match[2]):2,renderedRows:match?Number(match[1]):2,renderedColumns:match?Number(match[2]):2,width:0,height:0,cell:0,gap:0,rowGap:0,compressed:false};
  for(const [key,fields]of [['viewport',['width','height']],['cardBounds',['x','y','width','height']]])if(fields.every(field=>Number.isFinite(value?.[key]?.[field])))next[key]=Object.freeze(Object.fromEntries(fields.map(field=>[field,value[key][field]])));
  if(Number.isFinite(value?.cardRadius))next.cardRadius=Math.max(0,Math.min(200,value.cardRadius));if(value?.floating===true)next.floating=true;if(value?.stableViewport===true)next.stableViewport=true;
  for(const key of ['rows','columns','renderedRows','renderedColumns'])if(Number.isFinite(value?.[key])&&value[key]>=1)next[key]=Math.floor(value[key]);
  for(const key of ['width','height','cell','gap','rowGap'])if(Number.isFinite(value?.[key])&&value[key]>=0)next[key]=value[key];
  next.compressed=value?.compressed===true||next.renderedColumns<next.columns;
  return next;
 }
 // 宿主稳定视口下始终按卡片锚点布局，浮层开关不改变根节点；旧宿主仍兼容 floating 协议。
 let viewportStyle;
 function applyLayout(){if(view==='background')return;const node=document.getElementById('root');if(!node?.style)return;const stable=layout.stableViewport&&view==='card',bounds=(stable||layout.floating)&&view==='card'?layout.cardBounds:null;if(!viewportStyle){viewportStyle=document.createElement('style');document.head.append(viewportStyle);}viewportStyle.textContent=stable?'html,body{overflow:hidden!important}':'';Object.assign(node.style,bounds?{position:'absolute',left:bounds.x+'px',top:bounds.y+'px',width:bounds.width+'px',height:bounds.height+'px',borderRadius:(layout.cardRadius||0)+'px'}:{position:'',left:'',top:'',width:'100%',height:'100%',borderRadius:''});}
 const requests=new Map(),disposers=new Set(),viewListeners=new Set(),routeListeners=new Set(),storageListeners={local:new Set(),cloud:new Set(),config:new Set(),notes:new Set()},polls=new Map(),loads=new Map(),libraries=new Map();
 const detailCloseListeners=new Set(),detailClosedListeners=new Set();let detailCloseTask=null;
 // 同组件页面广播与后台端口共用的轻量消息监听。
 const pageMessageListeners=new Set();
 const mediaPlayers=new Map(),MEDIA_EVENTS=new Set(['loadedmetadata','play','playing','pause','ended','waiting','canplay','volumechange','timeupdate','durationchange','seeking','seeked','ratechange','error']);
 // 关闭前仍可调用存储 RPC；保存失败只拒绝关闭，不把整个脚本标记为运行失败。
 async function beforeDetailClose(token){
  if(typeof token!=='string'||view!=='detail')return;
  try{
   if(!detailCloseTask)detailCloseTask=(async()=>{for(const callback of detailCloseListeners)if(await callback()===false)throw Error('组件暂时不能关闭');})();
   await detailCloseTask;if(!disposed)send('detailCloseResult',{token});
  }catch(error){if(!disposed)send('detailCloseResult',{token,error:String(error?.message||error)});}
  finally{detailCloseTask=null;}
 }
 // 卡片右键菜单的回调留在沙箱，宿主只保存显示字段并转发点击。
 const menuEntries=new Map(),menuHandlers=new Map();let menuSerial=0;
 const send=(type,value)=>parent.postMessage({type:'xtab-script:'+type,run,value},'*');
 // 后台或被遮挡的 iframe 可能暂停 rAF；有界等待仍需经过两次布局与最终安全校验。
 function layoutTick(callback){
  let frame,timer,done=false;
  const cancel=()=>{if(done)return;done=true;clearTimeout(timer);if(typeof cancelAnimationFrame==='function')cancelAnimationFrame(frame);disposers.delete(cancel);};
  const finish=()=>{if(done)return;cancel();if(!disposed)callback();};
  disposers.add(cancel);timer=setTimeout(finish,250);frame=requestAnimationFrame(finish);return cancel;
 }
 // 首屏绘制与业务请求分开：组件自己的加载界面也可接替宿主加载层。
 function observeFirstPaint(){
  if(!['card','detail'].includes(view)||typeof MutationObserver!=='function'||typeof requestAnimationFrame!=='function')return;
  const root=document.getElementById('root');let cancelFrame=null,done=false;
  function visible(node){if(node.nodeType===3)return !!node.textContent?.trim();if(node.nodeType!==1||['script','style','link'].includes(node.localName))return false;const css=getComputedStyle(node);if(css.display==='none'||css.visibility==='hidden'||css.opacity==='0')return false;const rect=node.getBoundingClientRect?.();if(rect&&(!rect.width||!rect.height))return false;return ['img','svg','input','canvas'].includes(node.localName)||Array.from(node.childNodes||[]).some(visible);}
  function check(){if(done||disposed||cancelFrame||!Array.from(root.childNodes||[]).some(visible))return;cancelFrame=layoutTick(()=>{cancelFrame=layoutTick(()=>{cancelFrame=null;if(disposed||done)return;if(!Array.from(root.childNodes||[]).some(visible))return;done=true;observer.disconnect();resize?.disconnect();send('viewPainted',{});});});}
  const observer=new MutationObserver(check),resize=typeof ResizeObserver==='function'?new ResizeObserver(check):null;observer.observe(root,{subtree:true,childList:true,characterData:true,attributes:true});resize?.observe(root);check();disposers.add(()=>{done=true;observer.disconnect();resize?.disconnect();cancelFrame?.();});
 }
 // 只按宿主请求采集安全画面；默认卡片在采集成功后由宿主卸载。
 async function captureStatic(token,mode){
  if(view!=='card'||disposed)return;
  try{
   const root=document.getElementById('root');
   function assertSafe(){if(requests.size||loads.size)throw Object.assign(Error('卡片业务读取尚未结束'),{retryable:true});if(mediaPlayers.size||(!['cover','auto'].includes(mode)&&(menuEntries.size||detailClosedListeners.size))||root.matches?.('[contenteditable],[data-xtab-private]')||root.querySelector?.('input,textarea,select,[contenteditable],[data-xtab-private],video,audio,canvas'))throw Error('卡片仍有交互、任务或私密内容');if(root.matches?.('[aria-busy="true"],[data-xtab-loading]')||root.querySelector?.('[aria-busy="true"],[data-xtab-loading]'))throw Object.assign(Error('卡片初始化尚未结束'),{retryable:true});}
   assertSafe();
   if(mode==='entry'){send('staticCapture',{token,safe:true});return;}
   if(document.fonts?.ready)await document.fonts.ready;
   // 两帧前后核对实际布局；仍在变动时交给宿主有界重试，不保存过渡画面。
   const geometry=()=>JSON.stringify([root,...Array.from(root.querySelectorAll?.('*')||[]).slice(0,500)].map(node=>{const r=node.getBoundingClientRect?.();return r?[r.x,r.y,r.width,r.height]:null;}));
   const before=geometry();
   if(typeof requestAnimationFrame==='function')await new Promise(resolve=>layoutTick(()=>layoutTick(resolve)));
   if(disposed)throw Error('卡片已停止');assertSafe();
   if(before!==geometry()||document.fonts?.status==='loading'||root.getAnimations?.({subtree:true}).some(a=>a.playState==='running'&&Number.isFinite(a.effect?.getComputedTiming().endTime)))throw Object.assign(Error('卡片布局或字体尚未稳定'),{retryable:true});
   const allowed=new Set('div button span p b strong em i small br ul ol li section article header footer main h1 h2 h3 h4 img svg g path circle ellipse rect line polyline polygon text tspan time label figure figcaption dl dt dd abbr mark hr'.split(' '));
   const svgAttrs=new Set('viewBox d cx cy r rx ry x y x1 x2 y1 y2 width height points fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset fill-rule clip-rule preserveAspectRatio'.split(' '));
   const keys='display position box-sizing width height min-width min-height max-width max-height padding padding-top padding-right padding-bottom padding-left margin margin-top margin-right margin-bottom margin-left border border-width border-style border-color border-radius border-top border-right border-bottom border-left background-color background-image background-size background-position background-repeat color opacity font-family font-size font-weight font-style line-height letter-spacing text-align text-decoration white-space word-break overflow overflow-x overflow-y text-overflow flex flex-direction flex-wrap flex-grow flex-shrink flex-basis align-items align-self align-content justify-content justify-items justify-self gap row-gap column-gap grid-template-columns grid-template-rows grid-column grid-row vertical-align top right bottom left transform transform-origin object-fit object-position box-shadow fill stroke stroke-width stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin text-shadow list-style-type list-style-position word-spacing font-variant font-variant-numeric isolation z-index'.split(' ');let count=0;const styleTable=[],styleIndex=new Map();
   function copy(node,depth=0){
    if(++count>500||depth>24)throw Error('静态卡片过于复杂');
    if(node.nodeType===3)return node.textContent||'';
    if(node.nodeType!==1)return null;
    let tag=node.localName;if(['style','script','link'].includes(tag))return null;
    if(['a','form'].includes(tag))tag='div';if(!allowed.has(tag))throw Error('无法静态化此节点');
    const css=getComputedStyle(node);if(css.display==='none'||css.visibility==='hidden')return null;
    const style={};for(const key of keys){const value=css.getPropertyValue(key);if(value&&!/url|image-set|expression|var\s*\(|[\\@;{}<>]/i.test(value))style[key]=value;}
    // 恢复旧图片采集的亚像素精度，避免 CSSOM 截短后窄文本多换一行。
    for(const key of ['width','height','grid-template-columns','grid-template-rows'])if(style[key])style[key]=style[key].replace(/\d+(?:\.\d+)?px/g,value=>Math.round(parseFloat(value)*64)/64+'px');
    // 自动宽度按钮保持内容自适应，避免像素序列化截断后中文标题意外换行。
    if(node.localName==='button'&&node.computedStyleMap?.().get('width')?.value==='auto')style.width='auto';
    if(style.position==='fixed'||style.position==='sticky')throw Error('静态卡片不能越界定位');
    if(node===root)Object.assign(style,{position:'relative',left:'0px',top:'0px',right:'auto',bottom:'auto',margin:'0px',transform:'none','border-radius':'0px'});
    const attrs={};if(tag==='img'){
     if(!node.complete)throw Object.assign(Error('静态图片尚未就绪'),{retryable:true});
     if(!node.naturalWidth)throw Error('静态图片加载失败');
     let src=node.currentSrc||node.src;
     if(typeof src!=='string'||src.length>64000||!/^data:image\/(?:png|jpeg|webp|gif);base64,[a-zA-Z0-9+/=]+$/.test(src)){
      // 仅转换已加载图片的像素；SVG 源码、外站 URL 和脚本不进入宿主，也不额外请求网络。
      const rect=node.getBoundingClientRect(),scale=Math.min(2,globalThis.devicePixelRatio||1),canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.min(512,Math.ceil(rect.width*scale)));canvas.height=Math.max(1,Math.min(512,Math.ceil(rect.height*scale)));
      try{canvas.getContext('2d').drawImage(node,0,0,canvas.width,canvas.height);src=canvas.toDataURL('image/png');}finally{canvas.width=canvas.height=0;}
      if(src.length>64000||!/^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(src))throw Error('静态图片超过大小上限');
     }
     attrs.src=src;
    }
    if(node.namespaceURI==='http://www.w3.org/2000/svg')for(const attr of node.attributes||[])if(svgAttrs.has(attr.name))attrs[attr.name]=attr.value;
    // 相同样式只传一份，维持原 256 KB 上限而不丢失月历节点。
    const signature=JSON.stringify(style);if(!styleIndex.has(signature)){styleIndex.set(signature,styleTable.length);styleTable.push(style);}
    return{tag,style:styleIndex.get(signature),attrs,children:Array.from(node.childNodes||[]).map(child=>copy(child,depth+1)).filter(child=>child!==null)};
   }
   const rect=root.getBoundingClientRect(),card={width:rect.width,height:rect.height,theme:layout.theme,tree:copy(root),styles:styleTable};
   // 只复用组件已经内嵌且实际使用的字体，不下载资源；字体与节点共享缓存体积上限。
   const used=new Set(styleTable.flatMap(style=>(style['font-family']||'').split(',').map(name=>name.trim().replace(/^['"]|['"]$/g,'')))),fonts=[],fontKeys=new Set();let fontBytes=0,ruleCount=0;
   function collectFonts(rules,depth=0){if(depth>4)return;for(const rule of rules||[]){if(++ruleCount>1000)throw Error('组件样式过于复杂');if(rule.type===5){const family=rule.style.getPropertyValue('font-family').trim().replace(/^['"]|['"]$/g,'');if(!used.has(family))continue;const src=/url\(["']?(data:font\/(?:woff2?|ttf|otf);base64,[A-Za-z0-9+/=]+)["']?\)/.exec(rule.style.getPropertyValue('src'))?.[1];if(!src)throw Error('组件字体无法随图片保存');const font={family,src,weight:rule.style.getPropertyValue('font-weight')||'normal',style:rule.style.getPropertyValue('font-style')||'normal',stretch:rule.style.getPropertyValue('font-stretch')||'normal'},key=JSON.stringify(font);if(fontKeys.has(key))continue;fontKeys.add(key);fontBytes+=src.length;if(fonts.length>=4||fontBytes>64000)throw Error('组件字体超过图片缓存上限');fonts.push(font);}else if(rule.cssRules)collectFonts(rule.cssRules,depth+1);}}
   for(const sheet of document.styleSheets||[]){let rules;try{rules=sheet.cssRules;}catch{continue;}collectFonts(rules);}
   if(fonts.length)card.fonts=fonts;
   if(new TextEncoder().encode(JSON.stringify(card)).length>256*1024)throw Error('静态卡片超过大小上限');
   send('staticCapture',{token,card});
  }catch(error){send('staticCapture',{token,error:String(error?.message||error),retryable:error?.retryable===true});}
 }
 // 声明只表示请求受理，宿主仍需通过写入/媒体屏障才能卸载。
 async function declareStatic(mode,options){
  if(view!=='card')throw Error('静态声明仅支持卡片视图');
  if(disposed)throw abort();
  await request('staticCard',{...clone(options),mode});
 }
 const named=(name,message)=>Object.assign(Error(message),{name});
 const abort=()=>named('AbortError','组件或任务已停止');
 // 页面路由由宿主写入地址栏，脚本只能提交短小的可见字符串。
 function pageRoute(value){
  const text=typeof value==='string'?value.trim():'';
  if(text.length>200||/[\u0000-\u001f\u007f]/.test(text))throw Error('页面路由无效');
  return text;
 }
 let debugging=false;const consoles=new Map();
 // 日志只复制有限结构，不触发 getter；循环对象和 BigInt 不会打断脚本。
 function debugLog(level,args,stack=''){
  if(!debugging||disposed)return;
  try{let budget=16000,nodes=200;const seen=new WeakSet();
   const text=value=>{const raw=String(value),out=raw.slice(0,Math.max(0,budget));budget-=out.length;return out.length<raw.length?out+'…[截断]':out;};
   const copy=(value,depth=0)=>{
    if(--nodes<0||budget<=0||depth>5)return '[截断]';
    if(value===null||typeof value==='number'||typeof value==='boolean')return value;
    if(typeof value!=='object')return text(value);
    if(seen.has(value))return '[循环引用]';seen.add(value);
    if(value instanceof Error)return {name:text(value.name),message:text(value.message),stack:text(value.stack||'')};
    const out=Array.isArray(value)?[]:{};
    for(const key of Object.keys(value).slice(0,30)){if(nodes<=0||budget<=0)break;const descriptor=Object.getOwnPropertyDescriptor(value,key);Object.defineProperty(out,text(key),{value:descriptor&&Object.hasOwn(descriptor,'value')?copy(descriptor.value,depth+1):'[访问器]',enumerable:true,configurable:true});}
    return out;
   };
   send('debug',{level,args:Array.from(args).slice(0,20).map(value=>copy(value)),stack:text(stack)});
  }catch{try{send('debug',{level,args:['[无法序列化日志]']});}catch{}}
 }
 function enableDebug(){debugging=true;for(const level of ['log','info','debug','warn','error','table']){const original=console[level];if(typeof original!=='function')continue;const wrapper=function(...args){original.apply(console,args);debugLog(level,args);};consoles.set(level,{original,wrapper});console[level]=wrapper;}}
 const report=reason=>{if(!disposed){debugLog('error',[reason],reason?.stack||'');send('error',String(reason?.message||reason||'脚本运行失败'));}};
 const invoke=(callback,...args)=>{try{Promise.resolve(callback(...args)).catch(report);}catch(error){report(error);}};
 // 后台消息与回复只接受普通 JSON，单条上限 256 KB，超限报错而非静默截断。
 function messageBytes(text){return typeof TextEncoder==='function'?new TextEncoder().encode(text).length:text.length*3;}
 function cloneMessage(value){const copy=clone(value===undefined?null:value);if(messageBytes(JSON.stringify(copy))>MESSAGE_LIMIT)throw Error('后台消息不能超过 256 KB');return copy;}
 async function handleBackgroundMessage(requestId,data){
  if(view!=='background'||disposed||typeof requestId!=='string')return;
  const handlers=[...backgroundHandlers];
  if(!handlers.length){send('backgroundReply',{requestId,error:'后台未注册消息处理函数'});return;}
  try{
   const payload=clone(data??null);let result,received=false;
   for(const callback of handlers){const value=await callback(payload);if(!received&&value!==undefined){result=value;received=true;}}
   if(!disposed)send('backgroundReply',{requestId,value:cloneMessage(received?result:null)});
  }catch(error){if(!disposed)send('backgroundReply',{requestId,error:String(error?.message||error)});}
 }
 // 校验 JSON 后复制，拒绝被 stringify 静默截断的函数、undefined、非有限数字和循环引用。
 function clone(value){
  const active=new Set();function check(item){
   if(item===null||typeof item==='string'||typeof item==='boolean'||typeof item==='number'&&Number.isFinite(item))return;
   if(!item||typeof item!=='object'||active.has(item))throw Error('只支持普通 JSON 数据');
   if(window.Vue?.isProxy?.(item))throw Error('请先将 Vue 响应式数据转换为普通 JSON');
   const proto=Object.getPrototypeOf(item);if(!Array.isArray(item)&&proto!==null&&proto?.constructor?.name!=='Object')throw Error('只支持普通 JSON 对象');
   active.add(item);for(const key of Object.keys(item)){const d=Object.getOwnPropertyDescriptor(item,key);if(!Object.hasOwn(d,'value'))throw Error('JSON 不能包含访问器');check(d.value);}
   if(Array.isArray(item))for(let i=0;i<item.length;i++)if(!Object.hasOwn(item,i))throw Error('JSON 数组不能包含空项');active.delete(item);
  }check(value);return JSON.parse(JSON.stringify(value));
 }
 // 宿主代理媒体：沙箱只提交地址与矩形，真实 video 元素在非沙箱宿主页面创建。
 function mediaUrl(value){
  const text=typeof value==='string'?value.trim():'';
  if(!text||text.length>2048)throw Error('媒体地址无效');
  let url;try{url=new URL(text)}catch{throw Error('媒体地址无效');}
  if(url.protocol!=='http:'&&url.protocol!=='https:')throw Error('媒体地址只支持 HTTP/HTTPS');
  return url.href;
 }
 function mediaRect(value){
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('媒体位置无效');
  const rect={};for(const key of ['x','y','width','height']){const number=value[key];if(typeof number!=='number'||!Number.isFinite(number))throw Error('媒体位置无效');rect[key]=number;}
  if(rect.width<=0||rect.height<=0||rect.width>20000||rect.height>20000)throw Error('媒体尺寸无效');
  return rect;
 }
 function mediaPicture(value){
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('画面设置必须为普通 JSON 对象');
  const patch=clone(value),keys=['fit','brightness','contrast','saturation','temperature'];
  for(const key of Reflect.ownKeys(value)){
   if(!keys.includes(key))throw Error('画面设置字段无效');
   const item=patch[key];
   if(key==='fit'){if(!['contain','cover','fill'].includes(item))throw Error('画面填充模式无效');}
   else if(typeof item!=='number'||!Number.isFinite(item)||item<(key==='temperature'?-1:0)||item>(key==='temperature'?1:2))throw Error('画面设置数值超出范围');
  }
  return patch;
 }
 function mediaPatch(options={}){
  if(!options||typeof options!=='object'||Array.isArray(options))throw Error('媒体参数无效');
  const patch={};
  if(options.type!==undefined){if(!['auto','hls','video'].includes(options.type))throw Error('媒体类型无效');patch.type=options.type;}
  for(const key of ['controls','autoplay','muted','loop','pauseIndicator'])if(options[key]!==undefined){if(typeof options[key]!=='boolean')throw Error('媒体参数无效');patch[key]=options[key];}
  if(options.volume!==undefined){if(typeof options.volume!=='number'||!Number.isFinite(options.volume)||options.volume<0||options.volume>1)throw Error('音量必须在 0 到 1 之间');patch.volume=options.volume;}
  if(options.title!==undefined){if(typeof options.title!=='string'||options.title.length>120||/[\u0000-\u001f\u007f]/.test(options.title))throw Error('媒体标题无效');patch.title=options.title.trim();}
  if(options.radius!==undefined){if(typeof options.radius!=='number'||!Number.isFinite(options.radius)||options.radius<0||options.radius>64)throw Error('媒体圆角无效');patch.radius=options.radius;}
  if(options.picture!==undefined)patch.picture=mediaPicture(options.picture);
  return patch;
 }
 async function createMedia(options={}){
  if(disposed)throw abort();
  if(mediaPlayers.size>=4)throw Error('同时播放的媒体最多 4 个');
  if(!options||typeof options!=='object'||Array.isArray(options))throw Error('媒体参数无效');
  const patch=mediaPatch(options);
  const created=await request('media',{action:'create',url:mediaUrl(options.url),rect:mediaRect(options.rect),...patch});
  if(disposed)throw abort();
  const mediaId=created?.id;if(typeof mediaId!=='string')throw Error('媒体创建失败');
  const entry={listeners:new Map()};mediaPlayers.set(mediaId,entry);
  const call=(action,extra={})=>{if(disposed||!mediaPlayers.has(mediaId))return Promise.reject(abort());return request('media',{action,mediaId,...extra});};
  return Object.freeze({
   setRect(value){return call('rect',{rect:mediaRect(value)}).then(()=>undefined);},
   setOverlayRects(value){if(!Array.isArray(value)||value.length>8)throw Error('媒体浮层矩形最多 8 个');return call('overlays',{rects:value.map(mediaRect)}).then(()=>undefined);},
   setVisible(value){if(typeof value!=='boolean')throw Error('显示参数无效');return call('visible',{visible:value}).then(()=>undefined);},
   setInteractive(value){if(typeof value!=='boolean')throw Error('交互参数无效');return call('interactive',{interactive:value}).then(()=>undefined);},
   play(){return call('play').then(()=>undefined);},
   pause(){return call('pause').then(()=>undefined);},
   seek(seconds){if(typeof seconds!=='number'||!Number.isFinite(seconds)||seconds<0)throw Error('播放位置无效');return call('seek',{seconds}).then(()=>undefined);},
   setMuted(value){if(typeof value!=='boolean')throw Error('静音参数无效');return call('muted',{muted:value}).then(()=>undefined);},
   setVolume(value){if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>1)throw Error('音量必须在 0 到 1 之间');return call('volume',{volume:value}).then(()=>undefined);},
   setPlaybackRate(value){if(typeof value!=='number'||!Number.isFinite(value)||value<0.25||value>4)throw Error('播放倍速必须在 0.25 到 4 之间');return call('rate',{playbackRate:value}).then(()=>undefined);},
   setPicture(value){return call('picture',{picture:mediaPicture(value)}).then(()=>undefined);},
   load(url,opts={}){return call('load',{url:mediaUrl(url),...mediaPatch(opts)}).then(()=>undefined);},
   state(){return call('state');},
   on(event,callback){if(!MEDIA_EVENTS.has(event))throw Error('不支持的媒体事件');if(typeof callback!=='function')throw Error('监听必须是函数');let set=entry.listeners.get(event);if(!set){set=new Set();entry.listeners.set(event,set);}set.add(callback);return ()=>{set.delete(callback);};},
   close(){if(!mediaPlayers.has(mediaId))return Promise.resolve();const current=mediaPlayers.get(mediaId);mediaPlayers.delete(mediaId);current.listeners.clear();return request('media',{action:'close',mediaId}).catch(()=>{}).then(()=>undefined);},
  });
 }
 function request(service,params,signal){
  if(disposed||signal?.aborted)return Promise.reject(abort());
  return new Promise((resolve,reject)=>{
   const id=String(++serial),cancel=()=>{if(!requests.has(id))return;requests.delete(id);send('cancel',{id});reject(named('AbortError','请求已取消'));};
   signal?.addEventListener('abort',cancel,{once:true});
   requests.set(id,{resolve,reject,cleanup:()=>signal?.removeEventListener('abort',cancel)});
   send('service',{id,service,params});
  });
 }
 // 先在浏览器中编码正文，FormData 的 boundary 与 Content-Type 使用浏览器生成值。
 function localFilePath(value){const text=String(value||'').trim();return /^[a-z][a-z0-9+.-]*:/i.test(text)?'':text.replace(/^\.\//,'')}
 async function localFileBytes(path){const base64=await request('file',{path,mode:'base64'});const binary=atob(base64),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return bytes}
 // 相对路径直接读取本机插件包；HTTP/HTTPS 地址仍走宿主网络代理。
 function localResponse(bytes,url){
  const headers=Object.freeze({'content-type':''});
  return Object.freeze({status:200,statusText:'OK',ok:true,url,redirected:false,type:'basic',headers,
   text:async()=>new TextDecoder().decode(bytes),json:async()=>JSON.parse(new TextDecoder().decode(bytes)),
   arrayBuffer:async()=>bytes.slice().buffer,blob:async()=>new Blob([bytes]),
   base64:async()=>{let result='';for(let i=0;i<bytes.length;i+=8192)result+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(result);}});
 }
 async function gmFetch(url,options={}){
  if(options.signal?.aborted)throw named('AbortError','请求已取消');
  const local=localFilePath(url);
  if(local){if((options.method||'GET').toUpperCase()!=='GET')throw Error('相对路径资源只支持 GET');return localResponse(await localFileBytes(local),local);}
  const timeout=options.timeout??0;if(!Number.isFinite(timeout)||timeout<0)throw Error('超时必须是非负毫秒数');
  const req=new Request(url,{...options,credentials:options.credentials??'omit'});
  if(!/^https?:/.test(req.url))throw Error('只支持 HTTP/HTTPS 地址');
  const body=req.body?Array.from(new Uint8Array(await req.arrayBuffer())):null;
  const response=await request('fetch',{url:req.url,options:{method:req.method,headers:Object.fromEntries(req.headers),body,credentials:req.credentials,mode:req.mode,redirect:req.redirect,cache:req.cache,timeout}},options.signal);
  const bytes=new Uint8Array(response.body||[]),headers=Object.freeze({...response.headers});
  return Object.freeze({status:response.status,statusText:response.statusText||'',ok:response.ok,url:response.url||req.url,redirected:!!response.redirected,type:response.type||'basic',headers,
   text:async()=>new TextDecoder().decode(bytes),json:async()=>JSON.parse(new TextDecoder().decode(bytes)),
   arrayBuffer:async()=>bytes.slice().buffer,blob:async()=>new Blob([bytes],{type:headers['content-type']||''}),
   base64:async()=>{let result='';for(let i=0;i<bytes.length;i+=8192)result+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(result);}});
 }
 // 宿主在后台临时页面等待脚本声明的节点后只读提取结构化数据，脚本不能直接读取整页 DOM 或扩展 API。
 async function gmRenderPage(url,options={}){
  if(disposed)throw abort();
  if(!options||typeof options!=='object'||Array.isArray(options))throw Error('页面渲染选项无效');
  const signal=options.signal;
  if(signal!==undefined&&(typeof signal!=='object'||typeof signal.addEventListener!=='function'))throw Error('取消信号无效');
  const plain={};for(const key of Object.keys(options)){if(key==='signal')continue;if(!['mode','waitFor','timeout','delay','extract'].includes(key))throw Error('页面渲染选项不支持：'+key);plain[key]=options[key];}
  const href=new URL(String(url)).href;if(!/^https?:/.test(href))throw Error('只支持 HTTP/HTTPS 地址');
  return request('render',{url:href,options:clone(plain)},signal);
 }
 function storage(kind){
  const keyCheck=key=>{if(typeof key!=='string')throw Error('存储键必须是字符串');};
  return Object.freeze({
   async getItem(key){keyCheck(key);return request('storage',{kind,action:'get',key});},
   async setItem(key,value){keyCheck(key);await request('storage',{kind,action:'set',key,value:clone(value)});},
   async removeItem(key){keyCheck(key);await request('storage',{kind,action:'remove',key});},
   async keys(){return request('storage',{kind,action:'keys'});},
   onChange(callback){if(typeof callback!=='function')throw Error('监听必须是函数');if(disposed)throw abort();const set=storageListeners[kind];set.add(callback);if(set.size===1)void request('storage',{kind,action:'subscribe'}).catch(report);return ()=>{if(!set.delete(callback)||set.size)return;void request('storage',{kind,action:'unsubscribe'}).catch(error=>{if(!disposed)report(error);});};},
  });
 }
 // 任务函数留在沙箱；框架负责唤醒时通过消息调用，不把用户函数存入本地存储。
 function poll(options){
  if(disposed)throw abort();
  if(!options||typeof options.key!=='string'||!options.key||!Number.isFinite(options.interval)||options.interval<=0||!Number.isFinite(options.retryInterval??options.interval)||(options.retryInterval??options.interval)<=0||typeof options.load!=='function'||typeof options.onData!=='function'||options.onError!==undefined&&typeof options.onError!=='function')throw Error('GM_poll 参数无效');
  if(polls.has(options.key))return polls.get(options.key).handle;
  if(polls.size)throw Error('每个组件只能注册一个 GM_poll 任务，请先 stop 旧任务');
  // 旧组件的正数短周期自动提高，开发者控制台给出迁移提示。
  const interval=Math.max(3600000,options.interval),retryInterval=Math.max(3600000,options.retryInterval??options.interval);
  if(interval!==options.interval||retryInterval!==(options.retryInterval??options.interval))console.warn('GM_poll 的 interval / retryInterval 最低为 1 小时，已自动提高，请修改组件源码');
  const taskId=String(++serial),entry={taskId,options,stopped:false,handle:null,ready:null};
  let rejectStopped;const stopped=new Promise((_,reject)=>{rejectStopped=reject;});stopped.catch(()=>{});
  entry.handle=Object.freeze({
   async refresh(settings={}){if(entry.stopped||disposed)throw abort();if(settings.force===true){if(Date.now()>gestureUntil)throw Error('请在点击或键盘事件中强制刷新');gestureUntil=0;}await Promise.race([entry.ready.then(()=>{if(entry.stopped||disposed)throw abort();return request('poll',{action:'refresh',taskId,force:settings.force===true});}),stopped]);},
   stop(){if(entry.stopped)return;entry.stopped=true;rejectStopped(abort());polls.delete(options.key);for(const [callId,load]of loads)if(load.taskId===taskId){load.controller.abort();loads.delete(callId);}if(!disposed)void request('poll',{action:'stop',taskId}).catch(report);},
  });
  polls.set(options.key,entry);entry.ready=request('poll',{action:'register',taskId,key:options.key,interval,retryInterval});entry.ready.catch(error=>{if(!entry.stopped){entry.stopped=true;if(polls.get(options.key)===entry)polls.delete(options.key);report(error);}});return entry.handle;
 }
 async function loadLibrary(url){
  if(disposed)throw abort();
  if(url==='player'){
   if(view==='background')throw Error('后台不支持播放器库');
   if(typeof globalThis.XtabPlayer?.createPlayer!=='function')throw Error('内置播放器库不可用');
   if(!libraries.has('builtin:player')){
    const sdk={createMedia,storage:storage('config'),onDispose(callback){if(disposed)throw abort();if(typeof callback!=='function')throw Error('监听必须是函数');disposers.add(callback);return ()=>disposers.delete(callback);}};
    libraries.set('builtin:player',Object.freeze({createPlayer(container,options){if(disposed)throw abort();return globalThis.XtabPlayer.createPlayer(container,options,sdk);}}));
   }
   return libraries.get('builtin:player');
  }
  const local=localFilePath(url);
  const href=local?'file:'+local:new URL(url).href;
  if(libraries.has(href))return libraries.get(href);
  let executing=false;
  const task=(async()=>{const source=local?await request('file',{path:local,mode:'text'}):await gmFetch(href).then(response=>{if(!response.ok)throw Error('在线库下载失败：HTTP '+response.status);return response.text();});if(!source.trim())throw Error('在线库内容为空');if(disposed)throw abort();executing=true;(0,eval)(source+'\n//# sourceURL='+href.replace(/[\r\n]/g,''));})();
  libraries.set(href,task);try{await task;}catch(error){if(!executing)libraries.delete(href);throw error;}
 }
 // 销毁顺序固定；通知结束前允许清理逻辑取消注册，拒绝启动新异步工作。
 function dispose(){
  if(disposed)return;disposed=true;
  // 后台停止钩子为同步 best-effort 收尾，先于其他清理执行且不等待异步任务。
  if(view==='background'){for(const callback of [...backgroundStopListeners])try{callback();}catch(error){send('error',String(error?.message||error));}backgroundStopListeners.clear();backgroundHandlers.clear();}
  for(const entry of polls.values())entry.handle.stop();
  for(const [level,{original,wrapper}]of consoles)if(console[level]===wrapper)console[level]=original;consoles.clear();debugging=false;
  // 清理异常仍报告到当前组件，但不会中断后续清理。
  const reportCleanup=error=>send('error',String(error?.message||error));
  for(const callback of disposers)try{Promise.resolve(callback()).catch(reportCleanup);}catch(error){reportCleanup(error);}disposers.clear();
  for(const task of requests.values()){task.cleanup();task.reject(abort());}requests.clear();
  detailCloseListeners.clear();detailClosedListeners.clear();viewListeners.clear();layoutListeners.clear();routeListeners.clear();for(const listeners of Object.values(storageListeners))listeners.clear();menuHandlers.clear();menuEntries.clear();mediaPlayers.clear();backgroundMessageListeners.clear();backgroundStateListeners.clear();backgroundPorts.clear();pageMessageListeners.clear();send('disposed');
 }
 window.addEventListener('error',event=>report(event.error||event.message));
 window.addEventListener('unhandledrejection',event=>report(event.reason));
 // 组件内默认禁止浏览器原生右键菜单（含输入框与组件内 stopPropagation）：在最早的捕获阶段拦截，组件自绘菜单仍可收到事件。
 window.addEventListener('contextmenu',event=>{
  let handled=false;const nativePrevent=typeof event.preventDefault==='function'?event.preventDefault.bind(event):null;
  try{Object.defineProperty(event,'preventDefault',{configurable:true,value(){handled=true;nativePrevent?.();}});}catch{}
  try{for(const name of ['stopPropagation','stopImmediatePropagation']){const native=event[name];if(typeof native==='function')Object.defineProperty(event,name,{configurable:true,value(){handled=true;return native.call(event);}});}}catch{}
  nativePrevent?.();
  // 组件未自行处理时，卡片视图仍通知宿主弹出组件菜单。
  queueMicrotask(()=>{if(!handled&&!disposed)send('context',{x:event.clientX,y:event.clientY});});
 },true);
 for(const type of ['click','keydown'])document.addEventListener(type,event=>{if(event.isTrusted)gestureUntil=Date.now()+500;},true);
 // 组件内任意按下都转发给宿主，外层右键菜单等浮层据此失去焦点即关闭。
 document.addEventListener('pointerdown',event=>{if(event.isTrusted&&!disposed)send('pointerdown');},true);
 document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.defaultPrevented&&view==='detail'&&!document.querySelector?.('dialog:modal')){event.preventDefault();send('escape');}});
 // iframe 从 DOM 移除时浏览器会触发 pagehide；不再注册已弃用的 unload，避免控制台报错。
 window.addEventListener('pagehide',dispose);
 window.addEventListener('message',async event=>{
  if(event.source!==parent)return;const message=event.data;
  // 宿主用 ping/pong 判断本文档是否仍是已启动的沙箱；重载后的新文档不回应，宿主据此重新初始化。
  if(message?.type==='xtab-script:measure'){try{parent.postMessage({type:'xtab-script:metrics',value:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio}},'*');}catch{}return;}
  if(message?.type==='xtab-script:prepare'){if(!started&&!disposed&&message.vue===true)void prepareVue().catch(()=>{});return;}
  if(message?.type==='xtab-script:ping'){if(started&&!disposed)try{parent.postMessage({type:'xtab-script:pong',token:message.token},'*');}catch{}return;}
  if(started&&message?.run===run){
   if(message.type==='xtab-script:dispose'){dispose();return;}
   if(disposed)return;
   if(message.type==='xtab-script:beforeDetailClose'){await beforeDetailClose(message.token);return;}
   // 详情关闭后把回传数据交给卡片注册的监听；只传内存数据，不写入存储。
   if(message.type==='xtab-script:detailClose'){for(const callback of detailClosedListeners)invoke(callback,clone(message.data??null));return;}
   if(message.type==='xtab-script:serviceResult'){const task=requests.get(message.id);if(task){requests.delete(message.id);task.cleanup();message.error?task.reject(named(message.errorName||'Error',message.error)):task.resolve(message.value);}return;}
   if(message.type==='xtab-script:backgroundMessage'){void handleBackgroundMessage(message.requestId,message.data);return;}
   // 组件界面端口接收后台广播与运行状态变化；后台视图忽略这类通知。
   if(message.type==='xtab-script:backgroundBroadcast'&&view!=='background'){const data=clone(message.data??null);for(const port of [...backgroundPorts])port.relayMessage(data);return;}
   if(message.type==='xtab-script:backgroundState'&&view!=='background'){
    backgroundState=message.state==='running'?'running':message.state==='starting'?'starting':'stopped';backgroundError=typeof message.error==='string'?message.error:'';backgroundStartedAt=Number.isFinite(message.startedAt)?message.startedAt:0;
    const info={state:backgroundState,startedAt:backgroundStartedAt,error:backgroundError};
    for(const callback of [...backgroundStateListeners])invoke(callback,info);
    return;
   }
   if(message.type==='xtab-script:pageMessage'&&view!=='background'){const data=clone(message.data??null);for(const callback of [...pageMessageListeners])invoke(callback,data);return;}
   if(message.type==='xtab-script:layout'){const next=readLayout(message.layout);if(JSON.stringify(next)!==JSON.stringify(layout)){layout=next;applyLayout();for(const callback of layoutListeners)invoke(callback,{...layout});}return;}
   if(message.type==='xtab-script:view'){if(view===message.view)return;if(message.view==='detail')previousFocus=document.activeElement;view=message.view;applyLayout();for(const callback of viewListeners)invoke(callback,view);if(view==='card')queueMicrotask(()=>previousFocus?.isConnected&&previousFocus.focus());return;}
  // 宿主在浮层外点击后转来合成 pointerdown，组件原有的外部点击关闭逻辑即可收起下拉。
  if(message.type==='xtab-script:outside'){document.dispatchEvent?.(new Event('pointerdown',{bubbles:true}));return;}
   if(message.type==='xtab-script:route'){const next=pageRoute(message.route);if(route===next)return;route=next;for(const callback of routeListeners)invoke(callback,route);return;}
   if(message.type==='xtab-script:storageChange'){for(const callback of storageListeners[message.kind]||[])invoke(callback,clone(message.event));return;}
   if(message.type==='xtab-script:staticCapture'){void captureStatic(message.token,message.mode);return;}
   if(message.type==='xtab-script:menuClick'){const callback=menuHandlers.get(String(message.id));if(callback)invoke(callback);return;}
   if(message.type==='xtab-script:mediaEvent'){const media=mediaPlayers.get(String(message.mediaId||''));if(media){const set=media.listeners.get(message.event);if(set)for(const callback of set)invoke(callback,message.data);}return;}
   const entry=[...polls.values()].find(item=>item.taskId===message.taskId);
   if(message.type==='xtab-script:pollAbort'){loads.get(message.callId)?.controller.abort();loads.delete(message.callId);return;}
   if(!entry||entry.stopped)return;
   if(message.type==='xtab-script:pollData'){invoke(entry.options.onData,clone(message.data),message.info);return;}
   if(message.type==='xtab-script:pollError'){const error=named(message.errorName||'Error',message.error);entry.options.onError?invoke(entry.options.onError,error):report(error);return;}
   if(message.type==='xtab-script:pollLoad'){
    const controller=new AbortController();loads.set(message.callId,{controller,taskId:entry.taskId});
    try{const data=clone(await entry.options.load({signal:controller.signal}));if(!controller.signal.aborted&&!disposed)send('pollResult',{callId:message.callId,data});}
    catch(error){if(!controller.signal.aborted&&!disposed)send('pollResult',{callId:message.callId,error:String(error?.message||error),errorName:error?.name});}finally{loads.delete(message.callId);}return;
   }
  }
  if(started||message?.type!=='xtab-script:init')return;
  started=true;run=message.run;view=message.view==='page'?'page':message.view==='detail'?'detail':message.view==='background'?'background':'card';route=pageRoute(message.route||'');if(message.debug)enableDebug();
  try{
   const metadata=message.metadata||{};layout=readLayout(message.layout);applyLayout();
   if(metadata.vue)await prepareVue();
   if(disposed)return;
   const info=Object.freeze({name:metadata.name,description:metadata.description,preview:!!message.preview,get size(){return layout.size;},get theme(){return layout.theme;},get viewport(){return layout.viewport;},get cardBounds(){return layout.cardBounds;},get cardRadius(){return layout.cardRadius;},get view(){return view;},get route(){return route;},data:clone(message.initialData||{}),detailData:clone(message.detailData??null)});
   // 卡片外层样式句柄：沙箱没有同源权限，只提交视觉修改，由宿主作用于卡片外壳。
   const cardState={styles:new Map(),classes:new Set(),attributes:new Map()};
   // 与宿主共用同一份禁止列表：布局、层级和交互属性会覆盖桌面操作，必须拒绝。
   const CARD_BLOCKED=new Set(['position','inset','inset-block','inset-inline','top','right','bottom','left','z-index','width','height','min-width','min-height','max-width','max-height','margin','margin-top','margin-right','margin-bottom','margin-left','display','visibility','pointer-events','overflow','overflow-x','overflow-y']);
   /** 规范化样式名，兼容 boxShadow 写法，并拒绝布局属性。 */
   function cardPropertyName(value){const text=typeof value==='string'?value.trim():'';if(!text)throw Error('卡片样式名不能为空');const name=text.startsWith('--')?text:text.replace(/[A-Z]/g,letter=>'-'+letter.toLowerCase());if(name.length>64||!/^(?:--[a-zA-Z0-9_-]+|[a-z][a-z0-9-]*)$/.test(name))throw Error('卡片样式名无效');if(CARD_BLOCKED.has(name))throw Error('卡片样式不允许修改布局属性：'+name);return name;}
   /** 样式值只接受非空字符串或有限数字，长度上限 2000。 */
   function cardPropertyValue(value){const text=typeof value==='string'?value.trim():typeof value==='number'&&Number.isFinite(value)?String(value):'';if(!text)throw Error('卡片样式值不能为空');if(text.length>2000)throw Error('卡片样式值过长');return text;}
   /** 类名与特性名沿用浏览器命名规则，特性名额外拒绝事件与保留名称。 */
   function cardClassName(value){const text=typeof value==='string'?value.trim():'';if(text.length>64||!/^-?[a-zA-Z_][a-zA-Z0-9_-]*$/.test(text))throw Error('卡片类名无效');return text;}
   function cardAttributeName(value){const text=typeof value==='string'?value.trim():'';if(text.length>64||!/^[a-z][a-z0-9-]*$/.test(text)||['class','id','style','slot'].includes(text)||/^on/.test(text))throw Error('卡片特性名无效');return text;}
   const cardSend=(action,params)=>{if(disposed)throw abort();send('card',{action,...params});};
   /** 菜单名称与提示只接受短字符串，避免撑破宿主菜单。 */
   function menuLabel(value){const text=typeof value==='string'?value.trim():'';if(!text||text.length>40)throw Error('菜单名称无效');return text;}
   function menuTitle(value){if(value===undefined||value===null)return '';if(typeof value!=='string'||value.length>80)throw Error('菜单标题无效');return value.trim();}
   const menuId=value=>typeof value==='string'?value:typeof value?.id==='string'?value.id:'';
   /** 菜单项句柄：修改显示字段或移除，ID 在运行期间唯一且不可变。 */
   const menuHandle=item=>Object.freeze({
    id:item.id,
    update(patch){
     const id=item.id;if(!menuEntries.has(id))throw Error('菜单项已移除');
     if(!patch||typeof patch!=='object')throw Error('菜单项配置无效');
     const next={...menuEntries.get(id)};
     if(Object.hasOwn(patch,'label'))next.label=menuLabel(patch.label);
     if(Object.hasOwn(patch,'title'))next.title=menuTitle(patch.title);
     if(Object.hasOwn(patch,'disabled'))next.disabled=patch.disabled===true;
     if(Object.hasOwn(patch,'divider'))next.divider=patch.divider===true;
     menuEntries.set(id,next);cardSend('menu-update',{id,patch:next});
    },
    remove(){const id=item.id;if(!menuEntries.delete(id))return;menuHandlers.delete(id);cardSend('menu-remove',{id});},
   });
   // 逐项注册右键菜单；点击回调只在沙箱执行，宿主负责渲染与关闭菜单。
   const cardMenu=Object.freeze({
    add(options={},onClick){
     if(disposed)throw abort();
     if(typeof onClick!=='function')throw Error('菜单点击回调必须是函数');
     if(!options||typeof options!=='object')throw Error('菜单项配置无效');
     if(menuEntries.size>=16)throw Error('卡片菜单最多 16 项');
     const item={id:run+':'+(++menuSerial),label:menuLabel(options.label),title:menuTitle(options.title),disabled:options.disabled===true,divider:options.divider===true};
     menuEntries.set(item.id,item);menuHandlers.set(item.id,onClick);cardSend('menu-add',{item});return menuHandle(item);
    },
    remove(item){const id=menuId(item);if(!id||!menuEntries.delete(id))return;menuHandlers.delete(id);cardSend('menu-remove',{id});},
    clear(){if(!menuEntries.size)return;menuEntries.clear();menuHandlers.clear();cardSend('menu-clear',{});},
   });
   // 句柄每次返回同一对象，脚本可缓存；本地镜像用于同步读取操作结果。
   const cardHandle=Object.freeze({
    menu:cardMenu,
    /** 只读布局快照：声明与实际行列、像素宽高、当前格子与间距、是否被压缩。 */
    get layout(){return Object.freeze({...layout});},
    style:Object.freeze({
     setProperty(name,value,priority=''){const key=cardPropertyName(name),text=cardPropertyValue(value),level=priority===true||String(priority).toLowerCase()==='important'?'important':'';if(cardState.styles.size>=32&&!cardState.styles.has(key))throw Error('卡片样式最多 32 项');cardState.styles.set(key,text);cardSend('style',{name:key,value:text,priority:level});},
     removeProperty(name){const key=cardPropertyName(name);cardState.styles.delete(key);cardSend('style-remove',{name:key});},
     getPropertyValue(name){return cardState.styles.get(cardPropertyName(name))??'';},
    }),
    classList:Object.freeze({
     add(...tokens){for(const key of new Set(tokens.map(cardClassName))){if(cardState.classes.has(key))continue;if(cardState.classes.size>=32)throw Error('卡片类名最多 32 个');cardState.classes.add(key);cardSend('class-add',{names:[key]});}},
     remove(...tokens){for(const key of new Set(tokens.map(cardClassName))){if(!cardState.classes.delete(key))continue;cardSend('class-remove',{names:[key]});}},
     toggle(name,force){const key=cardClassName(name),next=typeof force==='boolean'?force:!cardState.classes.has(key);if(next===cardState.classes.has(key))return next;if(next){if(cardState.classes.size>=32)throw Error('卡片类名最多 32 个');cardState.classes.add(key);cardSend('class-add',{names:[key]});}else{cardState.classes.delete(key);cardSend('class-remove',{names:[key]});}return next;},
     contains(name){return cardState.classes.has(cardClassName(name));},
    }),
    setAttribute(name,value){const key=cardAttributeName(name),text=String(value??'');if(text.length>500)throw Error('卡片特性过长');if(!cardState.attributes.has(key)&&cardState.attributes.size>=16)throw Error('卡片特性最多 16 个');cardState.attributes.set(key,text);cardSend('attribute',{name:key,value:text});},
    removeAttribute(name){const key=cardAttributeName(name);cardState.attributes.delete(key);cardSend('attribute-remove',{name:key});},
    getAttribute(name){return cardState.attributes.get(cardAttributeName(name))??null;},
   });
   // notesStorage 仅用于备忘录正文，独立于通用 GM SDK 与配置存储。
   let taskRuntime;
   function tasks(){if(disposed)throw abort();if(!taskRuntime){if(!globalThis.XtabTasks?.createTaskRuntime)throw Error('通用任务 SDK 未加载');taskRuntime=globalThis.XtabTasks.createTaskRuntime({view,storage:api.GM_storage,connect:api.GM_backgroundConnect,onMessage:api.GM_onBackgroundMessage,broadcast:api.GM_backgroundBroadcast,onState:api.GM_onBackgroundStateChange,output:params=>request('taskOutput',params)});disposers.add(()=>taskRuntime.dispose());}return taskRuntime;}
   const taskAPI=Object.freeze(Object.fromEntries(['register','submit','list','onChange','cancel'].map(name=>[name,(...args)=>tasks()[name](...args)])));
   const api={GM_jobs:taskAPI,notesStorage:storage('notes'),root:document.getElementById('root'),GM_info:info,GM_staticCard:Object.freeze({entry:options=>declareStatic('entry',options),ready:options=>declareStatic('ready',options)}),GM_ui:uiAPI,GM_addStyle(css){const node=document.createElement('style');node.textContent=String(css);document.head.append(node);return node;},GM_storage:storage('local'),GM_cloudStorage:storage('config'),GM_fetch:gmFetch,GM_loadLibrary:loadLibrary,GM_poll:poll,GM_createMedia:createMedia,GM_renderPage:gmRenderPage,
    // 桌面右上侧提醒浮层：同 id 确认后不再重复弹出，由宿主统一记录确认状态。
    GM_notify(options){if(view==='background')throw Error('后台上下文不支持桌面提醒');return request('notify',clone(options));},
    // 插件包资源统一按相对路径读取，返回 data 地址、文本或 base64；离线时由宿主本机缓存响应。
    GM_readFile(path,options={}){const mode=['text','base64','dataurl'].includes(options?.mode)?options.mode:'dataurl';return request('file',{path:String(path),mode});},
    // 最多声明 32 个有限矩形，宿主负责裁切命中范围；预览不提升桌面浮层。
    GM_setSurfaces(value){if(view==='background')throw Error('后台上下文不支持浮动区域');if(!Array.isArray(value)||value.length>32||value.some(rect=>!rect||!['x','y','width','height'].every(key=>Number.isFinite(rect[key]))||rect.width<=0||rect.height<=0))throw Error('浮动区域无效');if(!disposed)send('surfaces',value.map(({x,y,width,height})=>({x,y,width,height})));},
    // 卡片视觉层句柄：桌面卡片与编辑器预览都可用，独立页与后台没有卡片。
    GM_getCard(){if(disposed)throw abort();if(view==='page')throw Error('独立页没有桌面卡片');if(view==='background')throw Error('后台上下文没有桌面卡片');return cardHandle;},
    // 组件界面连接后台上下文：未运行时按声明自动启动，返回独立消息端口。
    GM_backgroundConnect(options={}){
     if(view==='background')throw Error('后台上下文不能连接后台自身');
     if(disposed)throw abort();
     if(!options||typeof options!=='object'||Array.isArray(options))throw Error('后台选项无效');
     if(options.start!==undefined&&typeof options.start!=='boolean')throw Error('start 必须是布尔值');
     return request('background',{action:'connect',start:options.start!==false}).then(result=>{
      if(disposed)throw abort();
      backgroundState=result?.state==='running'?'running':result?.state==='starting'?'starting':'stopped';backgroundStartedAt=Number.isFinite(result?.startedAt)?result.startedAt:0;backgroundError=typeof result?.error==='string'?result.error:'';
      const listeners=new Set();let closed=false;
      const port={
       id:'bg-'+String(++serial),
       get state(){return backgroundState;},
       postMessage(data){if(closed||disposed)throw abort();const copy=cloneMessage(data);return request('background',{action:'post',data:copy}).then(value=>value===undefined?null:value);},
       onMessage(callback){if(typeof callback!=='function')throw Error('监听必须是函数');if(closed)throw Error('后台连接已关闭');listeners.add(callback);return ()=>listeners.delete(callback);},
       close(){if(closed)return Promise.resolve();closed=true;listeners.clear();backgroundPorts.delete(port);return Promise.resolve();},
       stop(){if(closed)return Promise.resolve();return request('background',{action:'stop'}).then(()=>undefined);},
       relayMessage(data){for(const callback of [...listeners])invoke(callback,data);},
      };
      backgroundPorts.add(port);
      return port;
     });
    },
    GM_onBackgroundStateChange(callback){if(typeof callback!=='function')throw Error('监听必须是函数');if(disposed)throw abort();backgroundStateListeners.add(callback);return ()=>backgroundStateListeners.delete(callback);},
    // 仅后台视图：处理组件界面消息，返回值为回复，抛出错误作为拒绝回传。
    GM_onBackgroundMessage(callback){if(view!=='background')throw Error('仅后台视图可注册消息处理函数');if(typeof callback!=='function')throw Error('监听必须是函数');if(disposed)throw abort();backgroundHandlers.add(callback);return ()=>backgroundHandlers.delete(callback);},
    GM_backgroundBroadcast(data){if(view!=='background')throw Error('仅后台视图可广播消息');if(disposed)throw abort();send('backgroundBroadcast',{data:cloneMessage(data)});},
    GM_onBackgroundStop(callback){if(view!=='background')throw Error('仅后台视图可注册停止回调');if(typeof callback!=='function')throw Error('监听必须是函数');backgroundStopListeners.add(callback);return ()=>backgroundStopListeners.delete(callback);},
    // 打开详情：第二个参数 data 作为 GM_info.detailData 交给详情沙箱；兼容写在 options.data。
    GM_openDetail(options={},data){
     if(options&&typeof options==='object'&&!Array.isArray(options)&&Object.hasOwn(options,'data')){if(data===undefined)data=options.data;const {data:_data,...rest}=options;options=rest;}
     const payload={view:'detail',options:clone(options)};
     if(data!==undefined)payload.data=clone(data);
     return request('detail',payload).then(()=>undefined);
    },
    // 卡片打开详情；详情内按形态导航到新实例，先完成关闭前保存，卡片保持冻结。
    GM_openDetailForm(form,options={},data){
     if(view!=='card'&&view!=='detail')throw Error('仅卡片或详情视图可按形态打开详情');
     if(!['dialog','pip','popup'].includes(form))throw Error('详情形态无效，仅支持 dialog、pip 或 popup');
     if(!options||typeof options!=='object'||Array.isArray(options))throw Error('详情选项必须为对象');
     if(Object.hasOwn(options,'data')){if(data===undefined)data=options.data;const {data:_data,...rest}=options;options=rest;}
     const payload={view:'detail',form,options:clone(options)};
     if(data!==undefined)payload.data=clone(data);
     return request('detail',payload).then(()=>undefined);
    },
    // 关闭详情并把 data 交给卡片注册的 GM_onDetailClose 回调。
    GM_closeDetail(data){
     const payload={view:'card'};
     if(data!==undefined)payload.data=clone(data);
     return request('detail',payload).then(()=>undefined);
    },
    // 详情内设置关闭时回传给卡片的数据，Esc、点击遮罩和宿主关闭按钮也会带上。
    GM_setDetailData(data){if(view!=='detail')throw Error('仅详情视图可设置返回数据');return request('detail',{action:'data',data:clone(data)}).then(()=>undefined);},
    GM_setDetailFullscreen:value=>request('detail',{fullscreen:value===true}).then(()=>undefined),GM_user:()=>request('user'),GM_getLocation:()=>request('location'),GM_openAccount:()=>request('account'),
    // 局部更新通过宿主校验，沙箱不直接操作外层弹窗。
    GM_setDetailOptions:options=>request('detail',{action:'update',options:clone(options)}).then(()=>undefined),
    // 卡片里调用会打开独立标签页；独立页里调用会保留当前标签页切换路由。
    GM_openPage:value=>request('page',{action:'open',route:pageRoute(value)}).then(()=>undefined),
    GM_setRoute:value=>request('page',{action:'set',route:pageRoute(value)}).then(()=>undefined),
    GM_onRouteChange(callback){if(typeof callback!=='function')throw Error('监听必须是函数');routeListeners.add(callback);return ()=>routeListeners.delete(callback);},
    // 同组件页面（卡片/详情/独立页）之间的普通 JSON 广播，不经过配置或业务存储。
    GM_pagePostMessage(data){if(view==='background')throw Error('后台上下文不支持跨页面消息');if(disposed)throw abort();send('pageMessage',{data:cloneMessage(data)});},
    GM_onPageMessage(callback){if(view==='background')throw Error('后台上下文不支持跨页面消息');if(typeof callback!=='function')throw Error('监听必须是函数');if(disposed)throw abort();pageMessageListeners.add(callback);return ()=>pageMessageListeners.delete(callback);},
    GM_onViewChange(callback){if(typeof callback!=='function')throw Error('监听必须是函数');viewListeners.add(callback);return ()=>viewListeners.delete(callback);},
    GM_onLayoutChange(callback){if(typeof callback!=='function')throw Error('监听必须是函数');if(disposed)throw abort();layoutListeners.add(callback);return ()=>layoutListeners.delete(callback);},
    GM_onDispose(callback){if(typeof callback!=='function')throw Error('清理回调必须是函数');if(disposed)throw abort();disposers.add(callback);return ()=>disposers.delete(callback);},
    GM_onBeforeDetailClose(callback){if(typeof callback!=='function')throw Error('关闭前回调必须是函数');if(disposed)throw abort();if(view!=='detail')throw Error('仅详情视图可注册关闭前回调');detailCloseListeners.add(callback);send('detailCloseGuard',{enabled:true});return ()=>{if(detailCloseListeners.delete(callback)&&!disposed)send('detailCloseGuard',{enabled:detailCloseListeners.size>0});};},
    // 卡片监听详情关闭并接收 GM_closeDetail / GM_setDetailData 回传的数据。
    GM_onDetailClose(callback){if(typeof callback!=='function')throw Error('详情关闭回调必须是函数');if(disposed)throw abort();if(view!=='card')throw Error('仅卡片视图可注册详情关闭回调');detailClosedListeners.add(callback);return ()=>detailClosedListeners.delete(callback);},
    // 打开网页：可选 options.newTab=false 在当前标签页打开，默认仍开新标签页。
    GM_openURL(url,options){if(Date.now()>gestureUntil)throw Error('请在点击或键盘事件中打开网页');const href=new URL(url);if(!['http:','https:'].includes(href.protocol))throw Error('只支持 HTTP/HTTPS');gestureUntil=0;const newTab=!(options&&typeof options==='object'&&options.newTab===false);send('open',{url:href.href,newTab});},
    // 打开内置聚合搜索页：每个搜索引擎一列；参数只含关键词与 1-4 个 http/https 搜索地址。
    GM_openAggregateSearch(options){
     if(Date.now()>gestureUntil)throw Error('请在点击或键盘事件中打开网页');
     if(!options||typeof options!=='object'||Array.isArray(options))throw Error('聚合搜索参数无效');
     const query=typeof options.query==='string'?options.query.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,220):'';
     if(!query)throw Error('请输入搜索内容');
     if(!Array.isArray(options.engines)||options.engines.length<1||options.engines.length>4)throw Error('搜索引擎数量需为 1-4 个');
     const engines=options.engines.map(item=>{
      if(!item||typeof item!=='object'||Array.isArray(item))throw Error('搜索引擎参数无效');
      const key=typeof item.key==='string'?item.key.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,120):'';
      const title=typeof item.title==='string'?item.title.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,40):'';
      let href;
      try{href=new URL(String(item.url||''));}catch{throw Error('搜索地址无效');}
      if(!['http:','https:'].includes(href.protocol)||href.username||href.password||!href.hostname)throw Error('只支持 HTTP/HTTPS');
      if(!title&&!key)throw Error('搜索引擎名称不能为空');
      return {key:key||title,title:title||key,url:href.href};
     });
     gestureUntil=0;
     const newTab=!(options.newTab===false);
     send('aggregate',{query,engines,newTab});
    },
   };
   if(metadata.vue)api.Vue=window.Vue;
   // 固定历史内置模板保留同步读取界面；数据仍走新的持久化通道，失败按组件错误报告。
   if(message.legacyBuiltin){
    const saved=Object.create(null);for(const key of await api.GM_storage.keys())saved[key]=await api.GM_storage.getItem(key);
    api.GM_getValue=(key,fallback=null)=>Object.hasOwn(saved,key)?clone(saved[key]):fallback;
    api.GM_setValue=(key,value)=>{const copy=clone(value);saved[key]=copy;void api.GM_storage.setItem(String(key),copy).catch(report);};
    api.GM_deleteValue=key=>{delete saved[key];void api.GM_storage.removeItem(String(key)).catch(report);};
   }
   if(disposed)return;
   observeFirstPaint();
   new Function(...Object.keys(api),'"use strict";\n'+message.code+'\n//# sourceURL=xtab-script-'+encodeURIComponent(metadata.name||'script')+'.js')(...Object.values(api));send('ready');
  }catch(error){report(error);}
 });
 // 组件内部先滚动；到达边界后把滚轮或触摸增量交给宿主，用于滚动桌面和切换分组。
 function edgeScrollable(target,delta){
  for(let node=target;node&&node!==document.body&&node!==document.documentElement;node=node.parentElement){
   if(!node||node.nodeType!==1||node.scrollHeight<=node.clientHeight+1)continue;
   const overflow=getComputedStyle(node).overflowY;
   if(!['auto','scroll','overlay'].includes(overflow))continue;
   const max=node.scrollHeight-node.clientHeight;
   if(delta>0?node.scrollTop<max-0.5:node.scrollTop>0.5)return true;
  }
  const root=document.scrollingElement;
  if(root&&root.scrollHeight>root.clientHeight+1){const max=root.scrollHeight-root.clientHeight;if(delta>0?root.scrollTop<max-0.5:root.scrollTop>0.5)return true;}
  return false;
 }
 // 鼠标一格约 100px；触控板小增量先累积，避免每个事件都让桌面滚动半格。
 let wheelAccum=0,wheelTimer=0;
 window.addEventListener('wheel',event=>{
  if(!run||view!=='card'||event.defaultPrevented||event.ctrlKey||Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
  const delta=event.deltaY;
  if(!Number.isFinite(delta)||!delta)return;
  if(edgeScrollable(event.target,delta))return;
  event.preventDefault();
  if(Math.sign(delta)!==Math.sign(wheelAccum))wheelAccum=0;
  wheelAccum+=delta;
  clearTimeout(wheelTimer);wheelTimer=setTimeout(()=>{wheelAccum=0},160);
  if(Math.abs(wheelAccum)<40)return;
  const step=wheelAccum;wheelAccum=0;
  send('gesture',{kind:'wheel',phase:'move',deltaY:step});
 },{passive:false});
 let touchY=0,startX=0,startY=0,touchForwarding=false,touchAxis='';
 window.addEventListener('touchstart',event=>{
  if(!run||view!=='card'||event.touches.length!==1)return;
  touchY=startY=event.touches[0].clientY;startX=event.touches[0].clientX;touchForwarding=false;touchAxis='';
  send('gesture',{kind:'pan',phase:'start',deltaY:0});
 },{passive:true});
 window.addEventListener('touchmove',event=>{
  if(!run||view!=='card'||event.touches.length!==1||event.defaultPrevented)return;
  const y=event.touches[0].clientY,x=event.touches[0].clientX,delta=touchY-y;
  // 先判定手势主轴：横向拖动交还组件（如轮播图），不抢事件也不转发。
  if(!touchAxis&&(Math.abs(startX-x)>8||Math.abs(startY-y)>8))touchAxis=Math.abs(startX-x)>Math.abs(startY-y)?'x':'y';
  if(touchAxis==='x'){touchForwarding=false;return;}
  if(touchAxis!=='y')return;
  touchY=y;
  if(!delta)return;
  if(edgeScrollable(event.target,delta)){touchForwarding=false;return;}
  // 组件内部没有可滚动区域或已到边界：接住手势，由宿主滚动桌面。
  event.preventDefault();
  touchForwarding=true;
  send('gesture',{kind:'pan',phase:'move',deltaY:delta});
 },{passive:false});
 const endTouch=()=>{
  if(!run||view!=='card'||!touchForwarding)return;
  touchForwarding=false;
  send('gesture',{kind:'pan',phase:'end',deltaY:0});
 };
 window.addEventListener('touchend',endTouch,{passive:true});
 window.addEventListener('touchcancel',endTouch,{passive:true});
})();
