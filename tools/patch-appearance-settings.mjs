import fs from 'node:fs/promises';
import path from 'node:path';

/** 归并导航入口和配置传参，保留历史入口兼容，重复运行保持幂等。 */
export async function patchAppearanceSettings(target='public/itab'){
 const file=path.join(target,'chunks/index-Bx-SdUO7.js');
 let code=await fs.readFile(file,'utf8');
 if(!code.includes('import("./appearance-settings.js")')){
  const names=['layout','time','wallpaper'];
  const loaders=names.map(name=>code.match(new RegExp('"\\./setting/'+name+'\\.vue":\\(\\)=>t\\(\\(\\)=>import\\("[^\\"]+"\\),__vite__mapDeps\\(\\[([^\\]]+)\\]\\)\\)')));
  if(loaders.some(item=>!item))throw Error('桌面外观设置补丁缺少面板加载入口');
  const dependencies=[...new Set(loaders.flatMap(item=>item[1].split(',')))];
  code=code.replace(loaders[0][0],'"./setting/layout.vue":()=>t(()=>import("./appearance-settings.js"),__vite__mapDeps(['+dependencies.join(',')+']))');
  code=code.replace(/\{name:"[^"]+",p:"[^"]*",id:"(?:time|wallpaper)"\},/g,'')
   .replace(/\{name:"[^"]+",p:"[^"]*",id:"layout"\}/,'{name:"桌面外观",p:"布局、时间日期、主题与壁纸",id:"layout"}')
   .replace('data:"lang"==t.activeComp.id?n.baseConfig:','data:["lang","layout"].includes(t.activeComp.id)?n.baseConfig:');
 }
 // 布局区块已移除，导航描述与当前展示内容保持一致。
 code=code.replace('p:"布局、时间日期、主题与壁纸"','p:"时间日期、主题与壁纸"');
 await fs.writeFile(file,code);
 await fs.copyFile('native/appearance-settings.js',path.join(target,'chunks/appearance-settings.js'));
 await fs.copyFile('native/appearance-settings.css',path.join(target,'appearance-settings.css'));
 const entry=path.join(target,'index.html');let html=await fs.readFile(entry,'utf8');
 if(!html.includes('/itab/appearance-settings.css'))html=html.replace('</head>','<link rel="stylesheet" href="/itab/appearance-settings.css">\n  </head>');
 await fs.writeFile(entry,html);
}
if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve('tools/patch-appearance-settings.mjs'))await patchAppearanceSettings();
