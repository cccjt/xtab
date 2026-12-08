import {_ as h} from './vendor-vue-QiEyXJYV.js?v=mxd517yx';
import {v as version} from './version-C6sBjQzu.js?v=mxd517yx';

// 产品介绍与设置页保持相同排版，不在界面暴露实现和构建细节。
export default {
 name: 'XtabAbout',
 render() {
  return h('section', {class:'setting-panel xtab-about'}, [
   h('img', {src:'/icons/icon128.png',alt:'xTab',width:64,height:64,style:'border-radius:16px;margin-bottom:16px'}),
   h('h2', {style:'font-size:22px;font-weight:600;margin-bottom:8px'}, 'xTab 新标签页'),
   h('p', {class:'d-sub',style:'margin-bottom:24px'}, `版本 ${version}`),
   h('p', {style:'line-height:1.8'}, '让常用网址、桌面组件和备忘录，陪你开始每一天。'),
   h('p', {class:'d-sub',style:'line-height:1.8;margin-top:12px'}, '使用云创未来账号，备份与同步你的桌面。'),
   h('a', {href:'https://www.ycwlsoft.com',target:'_blank',rel:'noopener noreferrer',class:'link',style:'display:inline-block;margin-top:24px'}, '官网'),
  ]);
 },
};
