import {_ as h} from './vendor-vue-QiEyXJYV.js';
import LayoutSettings from './layout-78Xw3X7T.js';
import TimeSettings from './time-DerGsqWw.js';
import WallpaperSettings from './wallpaper-Bj-bbvdk.js';

/** 合并展示三个原有设置面板，直接使用各自配置对象，保留响应式保存与历史设置。 */
export default {
 name:'XtabAppearanceSettings',
 props:{data:{type:Object,required:true}},
 setup(props){
  return ()=>h('div',{class:'xtab-appearance-settings'},[
   ['layout','布局',LayoutSettings],
   ['time','时间 / 日期',TimeSettings],
   ['wallpaper','主题 / 壁纸',WallpaperSettings],
  ].map(([key,title,component])=>h('section',{key,class:'xtab-appearance-section','aria-label':title},[
   h('h3',{class:'xtab-appearance-title'},title),
   h(component,{data:props.data[key]}),
  ])));
 },
};
