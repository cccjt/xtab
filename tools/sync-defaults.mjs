import fs from 'node:fs/promises';
import path from 'node:path';

/** 项目默认配置以源码 JSON 为唯一来源，同步首次启动与两种重置入口。 */
export async function syncDefaults(target='public/itab'){
 const defaults=JSON.parse(await fs.readFile('src/itab-defaults.json','utf8'));
 await fs.writeFile(path.join(target,'defaults.json'),JSON.stringify(defaults));
 await fs.writeFile(path.join(target,'chunks/native-defaults.js'),'export default '+JSON.stringify(defaults)+';\n');
 const file=path.join(target,'chunks/globStorageState-Ci2MglOw.js'),source=await fs.readFile(file,'utf8');
 const start=source.indexOf('},h=')+4,end=source.indexOf(',d=Object.freeze');
 if(start<4||end<start)throw Error('默认设置模块结构已变化，请核对重置入口');
 await fs.writeFile(file,source.slice(0,start)+JSON.stringify(defaults.baseConfig)+source.slice(end));
}
