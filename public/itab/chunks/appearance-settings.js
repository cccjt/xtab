import {_ as h} from './vendor-vue-QiEyXJYV.js?v=searchfix20261207';
import TimeSettings from './time-DerGsqWw.js?v=searchfix20261207';
import SearchSettings from './search-CVdFS_gd.js?v=searchfix20261207';

/** 桌面外观包含时间与搜索栏；壁纸设置已独立成页。 */
export default {
 name:'XtabAppearanceSettings',
 props:{data:{type:Object,required:true}},
 setup(props){
  return ()=>h('div',{class:'xtab-appearance-settings'},[
   ['time','时间 / 日期',TimeSettings],
   ['search','搜索栏',SearchSettings],
  ].map(([key,title,component])=>h('section',{key,class:'xtab-appearance-section','aria-label':title},[
   h('h3',{class:'xtab-appearance-title'},title),
   h(component,{data:props.data[key]}),
  ])));
 },
};
