import fs from 'node:fs/promises';
import path from 'node:path';

/** 归并导航入口和配置传参，保留历史入口兼容，重复运行保持幂等。 */
export async function patchAppearanceSettings(target='public/itab'){
 const file=path.join(target,'chunks/index-Bx-SdUO7.js');
 let code=await fs.readFile(file,'utf8');
 if(!code.includes('import("./appearance-settings.js")')){
  const names=['layout','time','wallpaper','search'];
  const loaders=names.map(name=>code.match(new RegExp('"\\./setting/'+name+'\\.vue":\\(\\)=>t\\(\\(\\)=>import\\("[^\\"]+"\\),__vite__mapDeps\\(\\[([^\\]]+)\\]\\)\\)')));
  if(loaders.some(item=>!item))throw Error('桌面外观设置补丁缺少面板加载入口');
  const dependencies=[...new Set(loaders.flatMap(item=>item[1].split(',')))];
  code=code.replace(loaders[0][0],'"./setting/layout.vue":()=>t(()=>import("./appearance-settings.js"),__vite__mapDeps(['+dependencies.join(',')+']))');
  code=code.replace(/\{name:"[^"]+",p:"[^"]*",id:"(?:time|wallpaper|open|search)"\},/g,'')
   .replace(/\{name:"[^"]+",p:"[^"]*",id:"layout"\}/,'{name:"桌面外观",p:"时间、日期与搜索栏",id:"layout"}')
   .replace('data:"lang"==t.activeComp.id?n.baseConfig:','data:["lang","layout","wallpaper","icon"].includes(t.activeComp.id)?n.baseConfig:');
 }
 // 壁纸设置从桌面外观里拆出来，作为独立入口排在它后面；壁纸页需要完整 baseConfig。
 if(!code.includes('id:"wallpaper"')){
  code=code.replace(/\{name:"桌面外观",p:"[^"]*",id:"layout"\}/,match=>match+',{name:"壁纸设置",p:"主题、壁纸与遮罩",id:"wallpaper"}');
 }
 if(!code.includes('"wallpaper"].includes'))code=code.replace('["lang","layout"].includes','["lang","layout","wallpaper"].includes');
 // 图标页改为合并页，需要完整 baseConfig 才能同时拿到 icon 与 open。
 if(!code.includes('"icon"].includes'))code=code.replace('["lang","layout","wallpaper"].includes','["lang","layout","wallpaper","icon"].includes');
 code=code.replace(/\{name:"图标",p:"[^"]*",id:"icon"\}/,'{name:"图标",p:"图标样式、间距与打开方式",id:"icon"}');
 code=code.replace('p:"时间日期、主题与壁纸"','p:"时间、日期与搜索栏"');
 if(!code.includes('import("./icon-settings.js")')){
  const icon=code.match(/".\/setting\/icon\.vue":\(\)=>t\(\(\)=>import\("\.\/icon-D1J0ceWc\.js"\),__vite__mapDeps\(\[([^\]]+)\]\)\)/);
  const open=code.match(/".\/setting\/open\.vue":\(\)=>t\(\(\)=>import\("\.\/open-CuzRWda0\.js"\),__vite__mapDeps\(\[([^\]]+)\]\)\)/);
  if(!icon||!open)throw Error('图标页合并打开方式缺少加载入口');
  const deps=[...new Set([...icon[1].split(','),...open[1].split(',')])];
  code=code.replace(icon[0],'"./setting/icon.vue":()=>t(()=>import("./icon-settings.js"),__vite__mapDeps(['+deps.join(',')+']))');
 }
 await fs.writeFile(file,code);
 await fs.copyFile('native/appearance-settings.js',path.join(target,'chunks/appearance-settings.js'));
 await fs.copyFile('native/icon-settings.js',path.join(target,'chunks/icon-settings.js'));
 await fs.copyFile('native/appearance-settings.css',path.join(target,'appearance-settings.css'));
 const entry=path.join(target,'index.html');let html=await fs.readFile(entry,'utf8');
 if(!html.includes('/itab/appearance-settings.css'))html=html.replace('</head>','<link rel="stylesheet" href="/itab/appearance-settings.css">\n  </head>');
 await fs.writeFile(entry,html);
}
if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve('tools/patch-appearance-settings.mjs'))await patchAppearanceSettings();
