import {_ as h} from './vendor-vue-QiEyXJYV.js?v=mxd517yx';
import IconSettings from './icon-D1J0ceWc.js?v=mxd517yx';
import OpenSettings from './open-CuzRWda0.js?v=mxd517yx';
import {D as Switch} from './d-switch-CM3806Fi.js?v=mxd517yx';

/** 图标页合并打开方式，原图标设置与数据绑定全部保留。 */
export default {
 name:'XtabIconSettings',
 props:{data:{type:Object,required:true}},
 setup(props){
  /** 关闭自动换行后所有图标排成一行并按屏幕宽度缩小。 */
  function toggleWrap(value){props.data.icon.autoWrap=!!value;}
  return ()=>h('div',{class:'xtab-appearance-settings xtab-icon-settings'},[
   h(IconSettings,{data:props.data.icon}),
   h('section',{class:'xtab-appearance-section','aria-label':'图标布局'},[
    h('h3',{class:'xtab-appearance-title'},'图标布局'),
    h('div',{class:'setting-panel'},[
     h(Switch,{async:true,title:'自动换行',modelValue:props.data.icon.autoWrap!==false,'onUpdate:modelValue':toggleWrap}),
    ]),
   ]),
   h('section',{class:'xtab-appearance-section','aria-label':'打开方式'},[
    h('h3',{class:'xtab-appearance-title'},'打开方式'),
    h(OpenSettings,{data:props.data.open}),
   ]),
  ]);
 },
};
