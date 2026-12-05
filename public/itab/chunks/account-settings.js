import {_ as h,f as mounted,v as unmounted} from './vendor-vue-QiEyXJYV.js';
import ResetSettings from './reset-DJCmQX6A.js';

// 同一分类集中管理账号、备份和重置，复用已有宿主操作及重置确认流程。
export default {
 name:'XtabAccountSettings',
 setup(){
  const open=panel=>window.__XTAB_OPEN(panel);
  // 宿主将可信账号表单挂入设置页，凭据不通过桌面消息通道传递。
  mounted(()=>open('account-mount'));
  unmounted(()=>open('account-unmount'));
  return ()=>h('div',{class:'xtab-account-settings'},[
   h('section',{class:'xtab-account-section'},[
    h('h3',null,'账号与同步'),
    h('div',{id:'xtab-account-host'}),
   ]),
   h('section',{class:'xtab-account-section'},[
    h('h3',null,'备份与恢复'),
    h('div',{class:'setting-panel xtab-account-row'},[
     h('div',null,[h('p',null,'本地桌面备份'),h('p',{class:'d-sub'},'导出、导入备份，或恢复上一次桌面')]),
     h('button',{type:'button',class:'xtab-account-action',onClick:()=>open('backup')},'管理备份'),
    ]),
   ]),
   h('section',{class:'xtab-account-section'},[
    h('h3',null,'重置设置'),
    h(ResetSettings),
   ]),
  ]);
 },
};
