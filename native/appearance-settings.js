import {_ as h} from './vendor-vue-QiEyXJYV.js';
import TimeSettings from './time-DerGsqWw.js';
import WallpaperSettings from './wallpaper-Bj-bbvdk.js';

/** 桌面外观仅展示时间与壁纸设置，直接使用各自配置对象进行响应式保存。 */
export default {
 name:'XtabAppearanceSettings',
 props:{data:{type:Object,required:true}},
 setup(props){
  return ()=>h('div',{class:'xtab-appearance-settings'},[
   ['time','时间 / 日期',TimeSettings],
   ['wallpaper','主题 / 壁纸',WallpaperSettings],
  ].map(([key,title,component])=>h('section',{key,class:'xtab-appearance-section','aria-label':title},[
   h('h3',{class:'xtab-appearance-title'},title),
   h(component,{data:props.data[key]}),
  ])));
 },
};
