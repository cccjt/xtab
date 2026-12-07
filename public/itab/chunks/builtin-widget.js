import {_ as h,T as Teleport,s as ref,f as onMounted,v as unmounted} from './vendor-vue-QiEyXJYV.js?v=layoutfix20261207';
import {SAVE_CONFIG} from './save_config-IJEg7Ryt.js?v=layoutfix20261207';
import {initialNativeStorage} from './builtin-data.js?v=layoutfix20261207';
import {nativeKind} from './builtin-catalog.js?v=layoutfix20261207';
import WidgetMoveHandle from './widget-move-handle.js?v=layoutfix20261207';
import {widgetLayer} from './widget-layer.js?v=layoutfix20261207';
import ItabCalendar from './itab-calendar.js?v=layoutfix20261207';
import ItabTopsearch from './itab-topsearch.js?v=layoutfix20261207';
import ItabWeather from './itab-weather.js?v=layoutfix20261207';
import ItabNotes from './itab-notes.js?v=layoutfix20261207';
import {notesClipPath} from './notes-surfaces.js?v=layoutfix20261207';

/** 固定原生模块宿主；全屏画布裁切为卡片，详情打开时取消裁切，避免弹窗被格子截断。 */
export default {props:{data:Object,preview:Boolean},setup(props){
 // 日历使用原版内置模块，保留原实例配置和旧数据，其他组件仍使用独立宿主。
 if(props.data.config.builtinTemplate==='calendar')return ()=>h(ItabCalendar,{data:props.data,preview:props.preview});
 // 热搜同样使用原版卡片和详情，禁止回退到 Panda 新闻组件。
 if(props.data.config.builtinTemplate==='topsearch')return ()=>h(ItabTopsearch,{data:props.data,preview:props.preview});
 // 原版天气界面通过适配器继续读取自有服务数据。
 if(props.data.config.builtinTemplate==='weather')return ()=>h(ItabWeather,{data:props.data,preview:props.preview});
 // 备忘录使用原版统一列表及编辑弹窗，卡片不再承载独立脚本。
 if(props.data.config.builtinTemplate==='notes')return ()=>h(ItabNotes,{data:props.data,preview:props.preview});
 const anchor=ref(),frame=ref(),visible=ref(false),expanded=ref(false),position=ref({}),error=ref(''),hovered=ref(false);
 const run=crypto.randomUUID();let lastRect='',timer,loaded=false,saveTimer,noteSurfaces=[],resizeObserver,visibilityObserver,inView=false,active=false;
 const send=value=>frame.value?.contentWindow?.postMessage(JSON.parse(JSON.stringify({...value,run})),location.origin);
 // 离屏只暂停活动，不销毁 iframe，保留游戏、表单与预览的当前状态。
 function updateActivity(){const next=!document.hidden&&(inView||expanded.value);if(next===active)return;active=next;if(loaded)send({type:'xtab-builtin:active',value:active});}
 // 目录 iframe 位于卡片内，使用局部坐标，滚动由浏览器处理，无需跨文档追踪位置。
 function previewBounds(){return {x:0,y:0,width:anchor.value.clientWidth,height:anchor.value.clientHeight};}
 function measure(){
  const el=anchor.value;if(!el)return;
  if(props.preview){
   const bounds=previewBounds(),key=JSON.stringify(bounds);if(lastRect===key)return;lastRect=key;
   position.value={position:'absolute',inset:0,width:'100%',height:'100%',border:0,background:'transparent',pointerEvents:'none',borderRadius:'inherit'};
   if(loaded)send({type:'xtab-builtin:layout',bounds});return;
  }
  const rect=el.getBoundingClientRect();
  // 浮层预览必须服从组件库滚动容器的裁切范围，不能越过弹窗边缘。
  const clip={top:Math.max(0,rect.top),right:Math.min(innerWidth,rect.right),bottom:Math.min(innerHeight,rect.bottom),left:Math.max(0,rect.left)};
  for(let parent=el.parentElement;parent&&parent!==document.body;parent=parent.parentElement){const css=getComputedStyle(parent);if(/hidden|auto|scroll|clip/.test(css.overflow+css.overflowX+css.overflowY)){const area=parent.getBoundingClientRect();clip.top=Math.max(clip.top,area.top);clip.right=Math.min(clip.right,area.right);clip.bottom=Math.min(clip.bottom,area.bottom);clip.left=Math.max(clip.left,area.left);}}
  const show=clip.right>clip.left&&clip.bottom>clip.top&&!!el.getClientRects().length;
  inView=show;updateActivity();
  if(props.preview&&!expanded.value)visible.value=show;else if(show)visible.value=true;
  const bounds={x:rect.left,y:rect.top,width:rect.width,height:rect.height};
  const layer=widgetLayer(el,props.preview?10012:5);
  const key=JSON.stringify([bounds,clip,expanded.value,show,layer,noteSurfaces]);if(lastRect===key)return;lastRect=key;
  // 便签是可并存的桌面浮窗，不能像普通详情弹窗一样拦截整张桌面。
  const clipPath=expanded.value?(props.data.config.builtinTemplate==='notes'?notesClipPath(clip,noteSurfaces,innerWidth,innerHeight):'none'):`inset(${clip.top}px ${Math.max(0,innerWidth-clip.right)}px ${Math.max(0,innerHeight-clip.bottom)}px ${clip.left}px round 18px)`;
  position.value={position:'fixed',inset:'0',width:'100vw',height:'100vh',border:0,background:'transparent',zIndex:expanded.value?2147483000:layer,visibility:show||expanded.value?'visible':'hidden',clipPath};
  if(loaded)send({type:'xtab-builtin:layout',bounds});
 }
 // 目录使用局部尺寸，桌面继续保留全屏画布坐标，支持独立详情弹窗。
 function initialize(){loaded=true;const rect=props.preview?null:anchor.value.getBoundingClientRect();send({type:'xtab-builtin:init',kind:nativeKind(props.data.config.builtinTemplate),template:props.data.config.builtinTemplate,storage:initialNativeStorage(props.data),legacy:{data:props.data.config.scriptData||{},storage:props.data.config.scriptStorage||{}},namespace:props.preview?'preview:'+props.data.config.builtinTemplate:(window.__XTAB_NAMESPACE||'local')+':'+props.data.id,preview:!!props.preview,active,bounds:props.preview?previewBounds():{x:rect.left,y:rect.top,width:rect.width,height:rect.height}});}
 function receive(event){
  if(event.source!==frame.value?.contentWindow||event.origin!==location.origin)return;
  if(event.data?.type==='xtab-builtin:ready'){initialize();return;}
  if(event.data?.run!==run)return;
  const {type,value,id}=event.data;
  if(type==='xtab-builtin:expanded'){expanded.value=!!value;lastRect='';measure();}
  if(type==='xtab-builtin:notes-surfaces'&&props.data.config.builtinTemplate==='notes'&&Array.isArray(value)&&value.length<=128){noteSurfaces=value;measure();}
  if(type==='xtab-builtin:store'){
   try{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length>150||Object.entries(value).some(([key,v])=>(!key.startsWith('newtab')&&key!=='apps')||typeof v!=='string'||v.length>200000)||new TextEncoder().encode(JSON.stringify(value)).length>262144)throw Error('组件数据超过保存容量，请导出并精简内容');props.data.config.nativeStorage=value;if(!props.preview){clearTimeout(saveTimer);SAVE_CONFIG('navConfig',true);}}catch(e){error.value=e.message;send({type:'xtab-builtin:storageError',value:e.message});}
  }
  if(type==='xtab-builtin:service'){
   if(typeof id!=='string'||id.length>80)return;
   const operation=props.preview?Promise.reject(Error('组件预览不请求在线数据')):window.__XTAB_SERVICE('native',{path:value?.path});
   Promise.resolve(operation).then(result=>send({type:'xtab-builtin:result',id,value:result}),e=>send({type:'xtab-builtin:result',id,error:String(e.message||e).slice(0,200)}));
  }
  if(type==='xtab-builtin:account')window.__XTAB_OPEN('account');
  if(type==='xtab-builtin:error')error.value=String(value).slice(0,300);
  if(type==='xtab-builtin:context'&&!props.preview&&Number.isFinite(value?.x)&&Number.isFinite(value?.y))anchor.value.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:value.x,clientY:value.y}));
 }
 function configure(event){if(event.detail?.id===props.data.id)send({type:'xtab-builtin:configure'});}
 window.addEventListener('message',receive);window.addEventListener('xtab:builtin-config',configure);
 // 标签页隐藏后取消桌面布局轮询；恢复时立即对齐浮层并恢复组件活动。
 function visibilityChanged(){clearInterval(timer);timer=undefined;if(!props.preview&&!document.hidden){measure();timer=setInterval(measure,120);}updateActivity();}
 document.addEventListener('visibilitychange',visibilityChanged);
 // 目录首次可见才加载，继续观察离屏状态以暂停活动；尺寸观察替代预览位置轮询。
 if(props.preview)onMounted(()=>{
  measure();resizeObserver=new ResizeObserver(measure);resizeObserver.observe(anchor.value);
  visibilityObserver=new IntersectionObserver(entries=>{inView=entries.some(entry=>entry.isIntersecting);if(inView)visible.value=true;updateActivity();});
  visibilityObserver.observe(anchor.value);
 });else onMounted(visibilityChanged);
 unmounted(()=>{clearInterval(timer);clearTimeout(saveTimer);resizeObserver?.disconnect();visibilityObserver?.disconnect();document.removeEventListener('visibilitychange',visibilityChanged);window.removeEventListener('message',receive);window.removeEventListener('xtab:builtin-config',configure);});
 // 预览直接嵌入滚动内容；只有桌面实例需要 Teleport 承载详情浮层。
 function renderFrame(){const node=h('iframe',{ref:frame,src:'/builtin/index.html',title:props.preview?props.data.name+'预览':props.data.name,style:position.value,referrerpolicy:'no-referrer',allow:"camera 'none'; microphone 'none'; geolocation 'none'",onLoad:initialize,onMouseenter:()=>hovered.value=true,onMouseleave:()=>hovered.value=false});return props.preview?node:h(Teleport,{to:'body'},[node]);}
 return ()=>h('section',{ref:anchor,class:'xtab-native-widget',style:{width:'100%',height:'100%',...(props.preview?{position:'relative',overflow:'hidden',borderRadius:'18px'}:{})},onClick:e=>e.stopPropagation()},[
  visible.value?renderFrame():null,
  !props.preview?h(WidgetMoveHandle,{anchor:()=>anchor.value,hovered:hovered.value,disabled:expanded.value||!visible.value}):null,
  error.value?h('span',{role:'alert',class:'xtab-script-error'},error.value):null
 ]);
}};
