import {_ as h} from './vendor-vue-QiEyXJYV.js';
import TimeSettings from './time-DerGsqWw.js';

/** 桌面外观只保留时间与日期；壁纸设置已独立成页。 */
export default {
 name:'XtabAppearanceSettings',
 props:{data:{type:Object,required:true}},
 setup(props){
  return ()=>h('div',{class:'xtab-appearance-settings'},[
   ['time','时间 / 日期',TimeSettings],
  ].map(([key,title,component])=>h('section',{key,class:'xtab-appearance-section','aria-label':title},[
   h('h3',{class:'xtab-appearance-title'},title),
   h(component,{data:props.data[key]}),
  ])));
 },
};
