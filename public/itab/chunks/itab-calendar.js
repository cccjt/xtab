import {_ as h,ae as asyncComponent,s as ref,v as unmounted} from './vendor-vue-QiEyXJYV.js?v=searchfix20261207';
import {_ as preload} from './preload-helper-Bj79fh9f.js?v=searchfix20261207';
import {setDialogApp} from './global-DJKr6lOz.js?v=searchfix20261207';
import {contentSize} from './icon-size.js?v=searchfix20261207';
import WidgetMoveHandle from './widget-move-handle.js?v=searchfix20261207';

// 直接复用 CRX 中的日历实现及其样式，农历和月历计算均由原模块负责。
const Calendar=asyncComponent(()=>preload(()=>import('./icon-Btm1_eyM.js?v=searchfix20261207'),['assets/icon-Co_iKyow.css?v=searchfix20261207']));
export default {props:{data:Object,preview:Boolean},setup(props){
 const anchor=ref(),hovered=ref(false),fontSize=ref(24);let observer;
 function bind(el){
  observer?.disconnect();anchor.value=el;if(!el)return;
  // 原版采用 em 排版，仅按卡片实际高度缩放字号，不改写用户保存的布局。
  observer=new ResizeObserver(()=>{fontSize.value=Math.max(12,Math.min(36,el.clientHeight/6.8));});observer.observe(el);
 }
 function open(){if(!props.preview)setDialogApp({...props.data,component:'calendar',insetType:'component'});}
 function configure(event){if(event.detail?.id===props.data.id)open();}
 window.addEventListener('xtab:builtin-config',configure);
 unmounted(()=>{observer?.disconnect();window.removeEventListener('xtab:builtin-config',configure);});
 return ()=>h('section',{ref:bind,class:'xtab-itab-calendar',style:{width:'100%',height:'100%',fontSize:fontSize.value+'px',overflow:'hidden',borderRadius:'inherit'},onMouseenter:()=>hovered.value=true,onMouseleave:()=>hovered.value=false,onClick:event=>{event.stopPropagation();open();}},[
  h(Calendar,{size:contentSize(props.data.size||'2x4')}),
  !props.preview?h(WidgetMoveHandle,{anchor:()=>anchor.value,hovered:hovered.value}):null
 ]);
}};
