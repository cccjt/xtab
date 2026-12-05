import {_ as h} from './vendor-vue-QiEyXJYV.js';
import ResetSettings from './reset-DJCmQX6A.js';

// 同一分类集中管理账号、备份和重置，复用已有宿主操作及重置确认流程。
export default {
 name:'XtabAccountSettings',
 setup(){
  const open=panel=>window.__XTAB_OPEN(panel);
  return ()=>h('div',{class:'xtab-account-settings'},[
   h('section',{class:'xtab-account-section'},[
    h('h3',null,'账号与同步'),
    h('div',{class:'setting-panel xtab-account-row'},[
     h('div',null,[h('p',null,'云创未来账号'),h('p',{class:'d-sub'},'设置自动保存在本机，访客与账号独立；登录后同步到云端')]),
     h('button',{type:'button',class:'xtab-account-action',onClick:()=>open('account')},'管理账号'),
    ]),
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
