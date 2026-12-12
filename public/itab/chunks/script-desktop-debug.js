import {setDebugCommandHook,setDebugEndHook} from './script-debug.js?v=v1118';

// 桌面卡片注册表只保存运行状态和控制函数，不读写桌面配置或组件存储。
const cards=new Map();
let installed=false,context=null,attached=new Set();

/** 注册桌面脚本卡片；同一 id 重新挂载时覆盖，返回的注销函数只移除本次注册。 */
export function registerDesktopCard(api){
 const id=String(api?.id||'');if(!id)return()=>{};
 cards.set(id,api);
 return()=>{if(cards.get(id)===api)cards.delete(id);};
}

/** 返回当前已挂载的桌面脚本卡片，供编辑器按实例或插件匹配。 */
export function listDesktopCards(){return [...cards.values()];}

/** 只保留与当前编辑器有关的卡片：正在编辑的实例或同一插件。 */
export function matchDesktopCards(list,{id,pluginId}={}){
 const wanted=id?String(id):'';
 return (list||[]).filter(card=>(wanted&&String(card.id)===wanted)||(pluginId&&card.pluginId()===pluginId));
}

function targets(){
 if(!context)return [];
 return matchDesktopCards(listDesktopCards(),{
  id:context.editorItem()?.id,
  pluginId:context.pluginId?.(),
 });
}

/** 卡片状态摘要；错误原文直接来自卡片当前的错误边界。 */
export function desktopSummary(){
 return targets().map(card=>({id:card.id,name:card.name(),...card.status()}));
}

/** 把编辑器当前源码临时推送到关联卡片，日志和错误回到当前调试会话，不写桌面配置。 */
export async function attachDesktopDebug(){
 const list=targets();
 attached=new Set(list.map(card=>String(card.id)));
 await Promise.all(list.map(card=>card.runDebug(context.source(),event=>{
  context.publish({...event,preview:'desktop',desktopId:card.id,version:context.version()});
 })));
 return desktopSummary();
}

/** 恢复关联卡片已保存的源码并停止转发日志。 */
export function detachDesktopDebug(){
 for(const id of attached){const card=cards.get(id);if(card)void card.stopDebug();}
 attached=new Set();
}

function detachAll(){for(const id of attached){const card=cards.get(id);if(card)void card.stopDebug();}attached=new Set();}

/**
 * 处理桌面调试命令；其他命令仍走原处理器，并在状态、源码更新和停止时同步桌面卡片。
 * 返回 handled=false 表示当前编辑器不接管该命令。
 */
export async function handleDesktopCommand(command,runCommand){
 if(!context||context.mode()!=='create')return{handled:false};
 const params=command.params||{};
 if(command.method==='desktop.list')return{handled:true,value:{cards:desktopSummary()}};
 if(command.method==='desktop.attach')return{handled:true,value:{cards:await attachDesktopDebug()}};
 if(command.method==='desktop.detach'){detachDesktopDebug();return{handled:true,value:{detached:true,cards:desktopSummary()}};}
 if(command.method==='desktop.view'){
  if(!['card','detail'].includes(params.view))throw Error('视图无效');
  const list=targets().filter(card=>attached.has(String(card.id)));
  if(!list.length)throw Error('请先发送 desktop.attach');
  for(const card of list)await card.changeView(params.view);
  return{handled:true,value:{view:params.view,cards:desktopSummary()}};
 }
 const value=await runCommand();
 if(['source.set','run'].includes(command.method)&&attached.size){
  const cards=await attachDesktopDebug();
  return{handled:true,value:{...value,desktop:cards}};
 }
 if(command.method==='stop'){detachDesktopDebug();return{handled:true,value:{...value,desktop:desktopSummary()}};}
 if(command.method==='status')return{handled:true,value:{...value,desktop:desktopSummary()}};
 return{handled:true,value};
}

/** 在编辑器 setup 中安装一次；会话结束或页面卸载时恢复所有卡片的已保存源码。 */
export function installDesktopDebug(next){
 context=next;
 if(installed)return;
 installed=true;
 setDebugCommandHook(async(command,signal,runCommand,sessionId)=>{
  if(signal?.aborted)throw Error('调试会话已结束，请重新复制帮助中的会话参数');
  if(!context||context.mode()!=='create'||(context.sessionId&&context.sessionId()!==sessionId))return runCommand();
  const result=await handleDesktopCommand(command,runCommand);
  return result.handled?result.value:runCommand();
 });
 setDebugEndHook(detachAll);
}
