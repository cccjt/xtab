import fs from 'node:fs/promises';
import path from 'node:path';

/** 最大宽度设置整体前置，保留单位切换、滑块及原有数据绑定。 */
export async function patchIconSettings(target='public/itab'){
 const file=path.join(target,'chunks/icon-D1J0ceWc.js');let code=await fs.readFile(file,'utf8');
 // 为第二块图标样式面板添加独立间距标记，避免与最大宽度面板贴合。
 code=code.replace('const h={class:"setting-panel"}','const h={class:"setting-panel xtab-icon-style-panel"}');
 const start=code.indexOf('s[19]||(s[19]=p("h2"'),end=code.indexOf(',p("div",{onClick:z',start);
 const first='d("span",null,[';
 if(code.includes(first+'s[19]')){await fs.writeFile(file,code);return;}
 if(start<0||end<0||!code.includes(first))throw Error('图标最大宽度设置补丁锚点缺失');
 const section=code.slice(start,end).replace('class:"mt20 setting-li-sub"','class:"setting-li-sub"');
 code=code.slice(0,start-1)+code.slice(end);
 code=code.replace(first,first+section+',');await fs.writeFile(file,code);
}
if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve('tools/patch-icon-settings.mjs'))await patchIconSettings();
