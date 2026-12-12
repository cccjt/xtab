import {BUILTINS as SCRIPT_BUILTINS,LEGACY_BUILTINS} from './builtin-scripts.js?v=v1118';
import {BUILTINS,REMOVED_IDS} from './builtin-catalog.js?v=v1118';
import {canMigrateBuiltinData} from './builtin-data.js?v=v1118';
import {SCRIPT_UID,newScriptUid} from './script-share.js?v=v1118';
export {BUILTINS};
const clone=value=>JSON.parse(JSON.stringify(value));
const templates=new Map(BUILTINS.map(item=>[item.id,item]));
const templateVersion=6;
const currentSources=new Map(SCRIPT_BUILTINS.map(item=>[item.id,item.source]));
const previousTemplates=new Map(LEGACY_BUILTINS.map(item=>[item.id,item.source]));
const canonicalSource=value=>typeof value==='string'?value.replace(/\r\n/g,'\n'):value;
// 仅升级本次预览生成的已知 v4 原样模板，避免覆盖用户随后编辑的内容。
const previewFingerprints={calendar:[5253,'9f31d93e'],worldClock:[7897,'da688758'],weather:[18100,'b0da89c7'],topsearch:[18100,'c0a8062d'],pandaSports:[18103,'e2fd5156'],pandaMonitor:[18106,'d00cfcad'],pandaStocks:[18099,'b08b4625'],pandaRates:[18102,'19d59944'],pandaScenery:[18100,'c23083c9'],pandaPainting:[18105,'96aac61a'],daysMatter:[5251,'ecc7ff32']};
// 仅修复已在开发预览生成且源码完全未改的初版，用户编辑过的脚本永不覆盖。
const firstVersionHashes={2048:'69045497',clock:'18530bc3',calendar:'1bec8a4d',calculator:'a9b695c7',worldClock:'add9f807',notes:'7b3f1d0b',todo:'dbf5250b',countdown:'904ad8c',daysMatter:'9be84dfe',timestamp:'86da328b',eat:'9901da31',dino:'c49266b2',weather:'df66005e',topsearch:'9eeef9c',movieCalendar:'8fe6a632'};
function sourceHash(source){let n=2166136261;for(let i=0;i<source.length;i++)n=Math.imul(n^source.charCodeAt(i),16777619);return (n>>>0).toString(16);}
/** 新实例只保存原生组件配置，用户脚本继续使用独立沙箱。 */
export function createBuiltin(id,data={}){
 const template=templates.get(id);if(!template)throw Error('未知内置组件：'+id);
 return {type:'component',component:'xtabBuiltin',customIcon:true,name:template.name,size:template.size,config:{builtinTemplate:id,templateVersion,nativeStorage:{},scriptData:clone({...data,template:id}),scriptStorage:{}}};
}
/** 从旧桌面选取当前组件必要数据，不传递其他组件或任何会话信息。 */
function initialData(item,snapshot){
 const storage=snapshot.storage||{},unwrap=value=>value?.data??value;
 const data={config:clone(item.config||{}),view:item.view??null};
 if(item.component==='notes')data.notes=clone(snapshot.notes||[]);
 if(item.component==='todo'){data.todos=clone(unwrap(storage['db:todo'])||storage.todo||[]);data.folders=clone(unwrap(storage['db:todoFolder'])||storage.todoFolder||[]);}
 if(item.component==='clock')data.showSecond=storage['app-clock-isShowSecond']??false;
 if(item.component==='worldClock'){data.zones=clone(storage['app-worldClock-tzList']||[]);data.worldClock=clone(storage['app-worldClock']||{});}
 if(item.component==='eat')data.menus=clone(unwrap(storage['db:eatMenus'])||storage.eatMenus||'');
 if(item.component==='countdown')data.dayoff=clone(storage['app-countdown-dayoff']||[]);
 return data;
}
/** 转换保持布局和旧配置，完整保留用户数据。 */
export function migrateBuiltins(input){
 const snapshot=clone(input);let count=0;
 function convert(items){
 // 已下架的组件模板从旧桌面移除；普通网址、文件夹和用户自定义脚本不受影响。
 const kept=items.filter(item=>item.type==='folder'||!(
  item.component==='xtabBuiltin'&&!templates.has(item.config?.builtinTemplate)||
  item.component==='xtabScript'&&REMOVED_IDS.has(item.config?.builtinTemplate)
 ));
 if(kept.length!==items.length){items.splice(0,items.length,...kept);}
 for(const item of items){if(item.type==='folder'){convert(item.children||[]);continue;}
  const config=item.config,template=templates.get(config?.builtinTemplate);
  // 旧脚本没有独立页身份时补齐唯一 ID；已存在但格式失效的同样替换。
  if(item.component==='xtabScript'&&config&&typeof config==='object'&&(typeof config.scriptUid!=='string'||!SCRIPT_UID.test(config.scriptUid))){config.scriptUid=newScriptUid();count++;}
  // 已在本轮预览转为原生、但没有等价数据结构的实例恢复固定旧模板，业务修改继续可见。
  if(item.component==='xtabBuiltin'&&template&&!canMigrateBuiltinData(item)){
   const original=config.sourceScript,version=config.legacyTemplateVersion;
   const known=typeof original==='string'&&(canonicalSource(original)===canonicalSource(currentSources.get(template.id))||canonicalSource(original)===canonicalSource(previousTemplates.get(template.id)));
   if(typeof original==='string'&&!known)continue;
   const restored=known?original:[1,2,3].includes(version)?previousTemplates.get(template.id):[4,5].includes(version)?currentSources.get(template.id):undefined;
   if(restored){item.component='xtabScript';config.sourceScript=restored;config.templateVersion=known&&canonicalSource(restored)===canonicalSource(previousTemplates.get(template.id))?3:version<=3?3:5;count++;}
   continue;
  }
  const preview=config?.templateVersion===4&&previewFingerprints[template?.id],source=canonicalSource(config?.sourceScript||'');
  const previousHash=config?.templateVersion===1?firstVersionHashes[template?.id]:config?.templateVersion===2&&template?.id==='notes'?'788e281b':null;
  // 只转换完整原样模板；即使保留内置标记，用户修改过一个字符也继续作为脚本。
  const untouched=template&&typeof config?.sourceScript==='string'&&(
   template.id==='notes'&&config.templateVersion===4&&source===canonicalSource(currentSources.get(template.id))||
   config.templateVersion===5&&source===canonicalSource(currentSources.get(template.id))||
   [1,2,3].includes(config.templateVersion)&&source===canonicalSource(previousTemplates.get(template.id))||
   preview&&source.length===preview[0]&&sourceHash(source)===preview[1]||
   previousHash&&sourceHash(source)===previousHash);
  if(item.component==='xtabScript'&&untouched){
   if(!canMigrateBuiltinData(item))continue;
   // 原样模板由固定原生模块替代，只移除冗余源码，业务配置和修改存储继续保留。
   item.component='xtabBuiltin';config.legacyTemplateVersion=config.templateVersion;config.templateVersion=templateVersion;config.nativeStorage=clone(config.nativeStorage||{});delete config.sourceScript;count++;continue;
  }
  // 清理开发预览已转原生的完整已知源码；未知或修改过的内容不删除。
  if(item.component==='xtabBuiltin'&&config?.templateVersion===templateVersion&&template&&typeof config.sourceScript==='string'&&(source===canonicalSource(currentSources.get(template.id))||source===canonicalSource(previousTemplates.get(template.id)))){delete config.sourceScript;count++;continue;}
  if(item.type!=='component'||!templates.has(item.component))continue;
  const next=createBuiltin(item.component,initialData(item,snapshot));
  const legacy={component:item.component,config:clone(item.config||{}),view:item.view??null};
  Object.assign(item,{component:next.component,customIcon:true,config:{...next.config,legacyBuiltin:legacy}});count++;
 }}
 for(const group of snapshot.navConfig||[])convert(group.children||[]);
 return {snapshot,count,warning:''};
}
