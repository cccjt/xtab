import {J as h,s as ref,b as watch,f as mounted,v as unmounted} from './vendor-vue-QiEyXJYV.js?v=v1118';
import {i as grid} from './globStorageState-Ci2MglOw.js?v=v1118';
import {parseSize,measureSizeLimits,layoutBounds,fitLayout} from './icon-size.js?v=v1118';
/** 脚本最少占两格；旧范围同样归一化，不把普通图标的最小尺寸抬高。 */
export function componentSizeBounds(bounds,limits,component){
 if(component!=='xtabScript')return layoutBounds(bounds,limits);
 const capacity={w:Math.max(2,limits.w),h:Math.max(2,limits.h)};
 const range=layoutBounds(bounds,capacity);
 for(const axis of ['w','h']){range.min[axis]=Math.max(2,range.min[axis]);range.max[axis]=Math.max(range.min[axis],range.max[axis]);}
 return range;
}
/** 右键菜单内仅改变当前图标尺寸，复用原版布局及保存事件。 */
export default {props:{active:String,visible:Boolean,bounds:Object,component:String},emits:['resize'],setup(props,{emit}){
 const value=ref(parseSize(props.active)),limits=ref({w:1,h:1});let observer;
 function measure(){limits.value=measureSizeLimits(grid.value);}
 function update(field,event){measure();const range=componentSizeBounds(props.bounds,limits.value,props.component);value.value=fitLayout({...value.value,[field]:Number(event.target.value)},range,range.max);emit('resize',`${value.value.h}x${value.value.w}`);}
 watch(()=>[props.active,props.visible,props.bounds,props.component],()=>{value.value=parseSize(props.active);if(props.visible)measure();});
 watch(grid,measure,{deep:true});
 mounted(()=>{measure();observer=new ResizeObserver(measure);const wrap=document.querySelector('#app-icon-grid-wrap');if(wrap)observer.observe(wrap);window.addEventListener('resize',measure);});
 unmounted(()=>{observer?.disconnect();window.removeEventListener('resize',measure);});
 // 使用项目统一的细轨道、蓝色进度和白心描边圆点。
 function slider(label,field){const range=componentSizeBounds(props.bounds,limits.value,props.component),min=range.min[field],max=range.max[field],current=fitLayout(value.value,range,range.max)[field];return h('label',{class:'xtab-size-slider'},[h('span',null,label),h('input',{type:'range',min,max,step:1,value:current,style:{'--xtab-progress':`${max>min?(current-min)/(max-min)*100:0}%`},'aria-label':`图标${label}`,'aria-valuetext':`${current} 格，范围 ${min}–${max} 格`,onInput:event=>update(field,event)}),h('output',null,String(current))]);}
 return ()=>h('div',{class:'xtab-size-controls',onClick:event=>event.stopPropagation(),onPointerdown:event=>event.stopPropagation()},[slider('宽度','w'),slider('高度','h')]);
}};
