import {_ as h,s as ref,b as watch,v as unmounted} from './vendor-vue-QiEyXJYV.js?v=layoutfix20261207';
import {SAVE_CONFIG} from './save_config-IJEg7Ryt.js?v=layoutfix20261207';
import {widgetStorage,scriptMessage,scriptSource,scriptService,websiteUrl} from './script-model.js?v=layoutfix20261207';
import WidgetMoveHandle from './widget-move-handle.js?v=layoutfix20261207';
/** 一张卡片对应一个独立沙箱；预览也使用相同运行边界。 */
export default {props:{data:Object,preview:Boolean},setup(props){
 const anchor=ref(),hovered=ref(false),frame=ref(),revision=ref(0),error=ref(''),status=ref('准备运行');let run=crypto.randomUUID(),timeout,lastService=0,lastOpen=0;
 function restart(){run=crypto.randomUUID();error.value='';status.value='准备运行';revision.value++;clearTimeout(timeout);}
 function initialize(){try{const code=scriptSource(props.data.config.sourceScript),storage=widgetStorage(props.data.config.scriptStorage||{});status.value='运行中';frame.value?.contentWindow?.postMessage({type:'xtab-script:init',run,code,storage,name:props.data.name,preview:!!props.preview,initialData:JSON.parse(JSON.stringify(props.data.config.scriptData||{}))},'*');timeout=setTimeout(()=>{error.value='脚本未完成初始化，可暂停后检查代码';},8000);}catch(e){error.value=e.message;}}
 function receive(event){
  if(!scriptMessage(event,frame.value?.contentWindow,run))return;
  const {type,value}=event.data;
  if(type==='xtab-script:service'){
   const current=run,id=value?.id;if(typeof id!=='string'||id.length>80)return;
   const reply=payload=>{if(run===current)frame.value?.contentWindow?.postMessage({type:'xtab-script:serviceResult',run,id,...payload},'*');};
   try{if(props.preview)throw Error('预览不请求真实服务');const query=scriptService(value);if(Date.now()-lastService<1000)throw Error('请求过于频繁，请稍后重试');lastService=Date.now();Promise.resolve(window.__XTAB_SERVICE(query.service,query.params)).then(result=>reply({value:result}),e=>reply({error:String(e.message||e).slice(0,200)}));}catch(e){reply({error:e.message});}return;
  }
  if(type==='xtab-script:open'){try{if(props.preview||Date.now()-lastOpen<1000)return;const href=websiteUrl(value);lastOpen=Date.now();window.open(href,'_blank','noopener,noreferrer');}catch(e){error.value=e.message;}return;}
  if(type==='xtab-script:store'){try{const storage=widgetStorage(value);props.data.config.scriptStorage=storage;if(!props.preview)SAVE_CONFIG('navConfig');}catch(e){error.value=e.message;}}
  if(type==='xtab-script:error'){clearTimeout(timeout);error.value=String(value||'脚本运行失败').slice(0,500);}
  if(type==='xtab-script:ready'){clearTimeout(timeout);status.value='运行中';}
  if(type==='xtab-script:context'&&!props.preview&&Number.isFinite(value?.x)&&Number.isFinite(value?.y)){const rect=frame.value.getBoundingClientRect();frame.value.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:rect.left+Math.max(0,Math.min(rect.width,value.x)),clientY:rect.top+Math.max(0,Math.min(rect.height,value.y))}));}
 }
 // 编辑和运行开关统一放在右键编辑弹窗，卡片不渲染悬浮工具条。
 watch(()=>[props.data.config.sourceScript,props.data.config.scriptEnabled],restart);window.addEventListener('message',receive);
 unmounted(()=>{clearTimeout(timeout);window.removeEventListener('message',receive);});
 return ()=>h('section',{ref:anchor,class:['xtab-script-widget',props.preview?'is-preview':''],onMouseenter:()=>hovered.value=true,onMouseleave:()=>hovered.value=false,onClick:event=>event.stopPropagation()},[
  !props.preview?h(WidgetMoveHandle,{anchor:()=>anchor.value,hovered:hovered.value}):null,
  props.data.config.scriptEnabled===false?h('div',{class:'xtab-script-paused'},'脚本已暂停'):h('iframe',{key:revision.value,ref:frame,src:'/sandbox/widget.html',sandbox:'allow-scripts',referrerpolicy:'no-referrer',loading:props.preview?'lazy':'eager',title:props.preview?'脚本组件预览':props.data.name,allow:"camera 'none'; microphone 'none'; geolocation 'none'",onLoad:initialize}),
  error.value?h('div',{class:'xtab-script-error',role:'alert'},[h('strong',null,'脚本运行出错'),h('span',null,error.value)]):null
 ]);
}};
