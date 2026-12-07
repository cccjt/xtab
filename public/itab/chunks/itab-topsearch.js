import {_ as h,ae as asyncComponent,s as ref,v as unmounted} from './vendor-vue-QiEyXJYV.js?v=mxd517yx';
import {_ as preload} from './preload-helper-Bj79fh9f.js?v=mxd517yx';
import {setDialogApp} from './global-DJKr6lOz.js?v=mxd517yx';
import {contentSize} from './icon-size.js?v=mxd517yx';
import WidgetMoveHandle from './widget-move-handle.js?v=mxd517yx';

// 复用原版深色榜单卡片，点击空白处打开原版热搜详情，新闻链接保持独立打开。
const Topsearch=asyncComponent(()=>preload(()=>import('./icon-Bd_tbDna.js?v=mxd517yx'),['assets/icon-djGKopPC.css?v=mxd517yx','itab-topsearch.css']));
export default {props:{data:Object,preview:Boolean},setup(props){
 const anchor=ref(),hovered=ref(false);
 function open(){if(!props.preview)setDialogApp({...props.data,component:'topsearch',insetType:'component'});}
 function configure(event){if(event.detail?.id===props.data.id)open();}
 window.addEventListener('xtab:builtin-config',configure);
 unmounted(()=>window.removeEventListener('xtab:builtin-config',configure));
 return ()=>h('section',{ref:anchor,class:'xtab-itab-topsearch',style:{width:'100%',height:'100%',fontSize:'22px',overflow:'hidden',borderRadius:'inherit'},onMouseenter:()=>hovered.value=true,onMouseleave:()=>hovered.value=false,onClick:event=>{event.stopPropagation();if(!event.target.closest('.top-tag,a'))open();}},[
  h(Topsearch,{size:contentSize(props.data.size||'2x4')}),
  !props.preview?h(WidgetMoveHandle,{anchor:()=>anchor.value,hovered:hovered.value}):null
 ]);
}};
