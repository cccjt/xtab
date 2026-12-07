import {_ as h,ae as asyncComponent,s as ref,v as unmounted} from './vendor-vue-QiEyXJYV.js?v=layoutfix20261207';
import {_ as preload} from './preload-helper-Bj79fh9f.js?v=layoutfix20261207';
import {setDialogApp} from './global-DJKr6lOz.js?v=layoutfix20261207';
import {contentSize} from './icon-size.js?v=layoutfix20261207';
import WidgetMoveHandle from './widget-move-handle.js?v=layoutfix20261207';

// 原版卡片整面可点击，详情使用原版列表弹窗，不再把编辑器塞进桌面格子。
const Notes=asyncComponent(()=>preload(()=>import('./icon-CgZgjwBU.js?v=layoutfix20261207'),['assets/icon-DVxHNw3s.css?v=layoutfix20261207','itab-notes.css']));
export default {props:{data:Object,preview:Boolean},setup(props){
 const anchor=ref(),hovered=ref(false);
 function open(){if(!props.preview)setDialogApp({...props.data,component:'notes',insetType:'component'});}
 function configure(event){if(event.detail?.id===props.data.id)open();}
 window.addEventListener('xtab:builtin-config',configure);
 unmounted(()=>window.removeEventListener('xtab:builtin-config',configure));
 return ()=>h('section',{ref:anchor,class:'xtab-itab-notes',role:'button',tabindex:props.preview?-1:0,'aria-label':'打开备忘录',style:{width:'100%',height:'100%',overflow:'hidden',borderRadius:'inherit',cursor:'pointer'},onMouseenter:()=>hovered.value=true,onMouseleave:()=>hovered.value=false,onKeydown:event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();open();}},onClick:event=>{event.stopPropagation();open();}},[
  h(Notes,{size:contentSize(props.data.size||'2x2')}),
  !props.preview?h(WidgetMoveHandle,{anchor:()=>anchor.value,hovered:hovered.value}):null
 ]);
}};
