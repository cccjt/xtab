import {_ as h} from './vendor-vue-QiEyXJYV.js?v=layoutfix20261207';
import IconSettings from './icon-D1J0ceWc.js?v=layoutfix20261207';
import OpenSettings from './open-CuzRWda0.js?v=layoutfix20261207';

/** 图标页合并打开方式，原图标设置与数据绑定全部保留。 */
export default {
 name:'XtabIconSettings',
 props:{data:{type:Object,required:true}},
 setup(props){
  return ()=>h('div',{class:'xtab-appearance-settings xtab-icon-settings'},[
   h(IconSettings,{data:props.data.icon}),
   h('section',{class:'xtab-appearance-section','aria-label':'打开方式'},[
    h('h3',{class:'xtab-appearance-title'},'打开方式'),
    h(OpenSettings,{data:props.data.open}),
   ]),
  ]);
 },
};
