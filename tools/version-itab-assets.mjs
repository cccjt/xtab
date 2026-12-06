import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * 给扩展内的本地 JS/CSS 与入口统一追加版本查询，避免固定文件名被浏览器长期缓存。
 * 参考包分块文件名带的是旧内容哈希，补丁改写后文件名不变，必须靠查询参数强制刷新。
 */
export async function versionItabAssets(target='public/itab',version=Date.now().toString(36)){
 const root=path.resolve(target),query=`?v=${version}`,files=[];
 async function walk(dir){
  for(const entry of await fs.readdir(dir,{withFileTypes:true})){
   const file=path.join(dir,entry.name);
   if(entry.isDirectory())await walk(file);
   else if(/\.js$/.test(entry.name))files.push(file);
  }
 }
 await walk(root);
 for(const file of files){
  let code=await fs.readFile(file,'utf8');
  // 预加载器必须按路径后缀识别 CSS，查询参数和片段不能使样式退化为模块预加载。
  if(path.basename(file).startsWith('preload-helper'))code=code.replace('t.endsWith(".css")','t.split(/[?#]/,1)[0].endsWith(".css")');
  code=code.replace(/(from\s*["'])(\.{1,2}\/[^"']+?\.(?:js|css))(["'])/g,`$1$2${query}$3`)
   .replace(/(import\s*\(\s*["'])(\.{1,2}\/[^"']+?\.(?:js|css))(["']\s*\))/g,`$1$2${query}$3`)
   .replace(/(["'])((?:chunks|assets|webfont|weather|app|audio|js|logo|icon|setting|img|login|sponsor)\/[^"']+?\.(?:js|css))(["'])/g,`$1$2${query}$3`)
   .replace(/(["'])(\/itab\/[^"']+?\.(?:js|css))(?:\?v=[^"']*)?(["'])/g,`$1$2${query}$3`);
  await fs.writeFile(file,code);
 }
 const index=path.join(root,'index.html');
 let html=await fs.readFile(index,'utf8');
 html=html.replace(/(src|href)="((?:\/itab\/|\.{1,2}\/)[^"]+?\.(?:js|css))(?:\?v=[^"]*)?"/g,`$1="$2${query}"`);
 await fs.writeFile(index,html);
}
if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve('tools/version-itab-assets.mjs'))await versionItabAssets();
