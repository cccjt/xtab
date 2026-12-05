import {_ as h,T as Teleport,s as ref,v as unmounted} from './vendor-vue-QiEyXJYV.js';
import {bindWidgetDrag} from './widget-drag.js';
import {widgetLayer} from './widget-layer.js';

/** 手柄浮于组件 iframe 上方；预览和详情不显示，卡片内部交互不受影响。 */
export default {props:{anchor:Function,hovered:Boolean,disabled:Boolean},setup(props){
 const position=ref(null);let release,boundElement,previous='';
 function measure(){
  const el=props.anchor(),rect=el?.getBoundingClientRect();
  if(!rect||!el.getClientRects().length||rect.width<30||rect.height<30){position.value=null;return;}
  const x=rect.right-30,y=rect.top+6;
  // 组件被分组或滚动容器裁切时，手柄也隐藏，不能盖到其他分组或弹窗上。
  let visible=x>=0&&y>=0&&x+24<=innerWidth&&y+24<=innerHeight;
  for(let parent=el.parentElement;visible&&parent&&parent!==document.body;parent=parent.parentElement){
   const css=getComputedStyle(parent);if(/hidden|auto|scroll|clip/.test(css.overflow+css.overflowX+css.overflowY)){const r=parent.getBoundingClientRect();visible=x>=r.left&&y>=r.top&&x+24<=r.right&&y+24<=r.bottom;}
  }
  const zIndex=widgetLayer(el,5)+1;
  const key=JSON.stringify([x,y,visible,zIndex]);if(key===previous)return;previous=key;
  position.value=visible?{left:x+'px',top:y+'px',zIndex}:null;
 }
 function bind(el){if(el===boundElement)return;release?.();boundElement=el;release=el?bindWidgetDrag(el,props.anchor):null;}
 const timer=setInterval(measure,120);
 unmounted(()=>{clearInterval(timer);release?.();});
 return ()=>!props.disabled&&position.value?h(Teleport,{to:'body'},[
  h('button',{ref:bind,type:'button',class:['xtab-widget-move',props.hovered?'is-visible':''],style:position.value,title:'拖动移动组件','aria-label':'移动组件',onClick:e=>{e.preventDefault();e.stopPropagation();}},[
   h('svg',{viewBox:'0 0 24 24',width:16,height:16,fill:'none',stroke:'currentColor','stroke-width':1.7,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},[
    h('path',{d:'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3'})
   ])
  ])
 ]):null;
}};
