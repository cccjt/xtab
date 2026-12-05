// 旧脚本与浮动便签统一迁入原版备忘录表，原始配置仍保留作备份。
const list=value=>Array.isArray(value)?value:[];
const plain=value=>typeof DOMParser!=='undefined'?new DOMParser().parseFromString(String(value||''),'text/html').body.textContent||'':String(value||'').replace(/<[^>]*>/g,'');
export function migrateItabNotes(snapshot){
 snapshot.notes ||= [];snapshot.storage ||= {};
 const rows=new Map(snapshot.notes.map(row=>[String(row.id),row]));
 function walk(items){for(const item of items){
  if(item.type==='folder'){walk(item.children||[]);continue;}
  const config=item.config;
  if(item.component!=='xtabBuiltin'||config?.builtinTemplate!=='notes'||config.itabNotesMigrated)continue;
  let native;
  try{native=JSON.parse(config.nativeStorage?.['newtab:v2:notes']||'null');}catch{continue;}
  const data=config.scriptData||{},saved=config.scriptStorage||{};
  // 已有原生正文优先；旧脚本仅在存在差量链时转为纯文本，完整 HTML 保持原样。
  const source=native?list(native.notes):[...list(data.notes),...list(saved.addedNotes)].map((row,index)=>{
   const value={...row,...saved['note:'+String(row.id??index)]};
   const patches=value.contentPatches||(value.contentPatch?[value.contentPatch]:[]);
   if(patches.length)value.content=patches.reduce((text,p)=>text.slice(0,p.start)+p.insert+text.slice(p.start+p.remove),plain(value.content));
   return value;
  });
  for(const [index,row] of source.entries()){
   if(!row||row._meta==='sync')continue;
   const id=native?('memo-'+item.id+'-'+(row.id??index)).slice(0,100):String(row.id??('memo-'+item.id+'-'+index));
   // 带时间戳的全局表更新优先于旧备份，删除状态一并迁入，避免复活历史便签。
   const current=rows.get(id),updated=Number(row.updatedAt||row.ut||row.ct)||0;
   if(current&&Number(current.lut||current.ut||0)>updated)continue;
   rows.set(id,{...current,id,title:String(row.title||''),content:String(row.content||''),ct:Number(row.createdAt||row.ct)||Date.now(),ut:updated||Date.now(),fixed:!!(row.pinned||row.fixed),deleted:!!row.deleted});
  }
  config.itabNotesMigrated=true;
 }}
 walk(snapshot.navConfig.flatMap(group=>group.children||[]));
 snapshot.notes=[...rows.values()];snapshot.storage.notesEnableV2=true;snapshot.storage.isNotesInited=true;
 return snapshot;
}
