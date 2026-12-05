// 历史业务数据转为参考组件的固定本地存储格式，原始字段仍留在快照中备份。
const list=value=>Array.isArray(value)?value:[];
const object=value=>value&&typeof value==='object'&&!Array.isArray(value)?value:{};
// 原版日期可能未补零；先规范化再验证真实日历，避免无效日期自动滚到下月。
function day(value){
 if(typeof value!=='string')return null;
 const match=value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);if(!match)return null;
 const normalized=`${match[1]}-${match[2].padStart(2,'0')}-${match[3].padStart(2,'0')}`,time=Date.parse(normalized+'T00:00:00Z');
 return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===normalized?normalized:null;
}
const stableId=(value,index)=>/^[A-Za-z0-9_-]{1,100}$/.test(String(value??''))?String(value):'legacy-'+index;
// 浏览器用原脚本相同的文本提取规则；无 DOM 环境保留常见实体及段落内容。
function plain(value){if(typeof DOMParser!=='undefined')return new DOMParser().parseFromString(String(value||''),'text/html').body.textContent||'';return String(value||'').replace(/<[^>]*>/g,'').replace(/&(?:amp|lt|gt|quot|apos|nbsp);/g,s=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&nbsp;':' '})[s]);}
/** 已有原生存储优先，桥接结果不修改调用方，重复打开不会覆盖新修改。 */
export function initialNativeStorage(item){
 const config=object(item?.config),data=object(config.scriptData),saved=object(config.scriptStorage),old=object(data.config||config.legacyBuiltin?.config),result={...object(config.nativeStorage)};
 const put=(key,value)=>{if(!Object.hasOwn(result,key))result[key]=JSON.stringify(value);};
 const rows=(key,added,prefix)=>[...list(data[key]),...list(saved[added])].map((entry,index)=>({...entry,...object(saved[prefix+String(entry.id??index)]),id:entry.id??index})).filter(entry=>!entry.deleted&&entry._meta!=='sync');
 const kind=config.builtinTemplate;
 // 快捷链接按 link-catalog 的 apps 数组读取；书签使用宿主补丁的完整本地目录。
 if(kind==='pandaLinks'&&Array.isArray(saved.state?.items))put('apps',saved.state.items.map((row,index)=>({type:0,id:stableId(row.id,index),name:row.name,href:row.url,imgPath:''})));
 if(kind==='pandaBookmarks'&&Array.isArray(saved.state?.items))put('newtab:native:bookmarks',{version:1,revision:'xtab-migration',library:{items:saved.state.items.map((row,index)=>({id:'legacy-bookmark-'+index,parentId:null,kind:'link',title:row.name,url:row.url,tags:[],addedAt:0,openedAt:null}))}});
 // 木鱼参考模型只保存今日与总次数；多日历史会由迁移判定保留在原脚本。
 if(kind==='pandaWoodfish'&&saved.state){const now=new Date(),today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');put('newtab:v2:wooden-fish-merit',{version:1,total:saved.state.total,today:saved.state.days?.[today]||0,day:today,streak:0,lastCheckIn:null,totalTaps:saved.state.total});}
 if(kind==='todo')put('newtab:v2:todos',{version:1,items:rows('todos','addedTodos','todo:').map((row,index)=>({id:stableId(row.id,index),text:String(row.content||row.text||''),date:day(row.date),time:null,notes:'',priority:'none',isCompleted:!!row.done,createdAt:0,updatedAt:0,completedAt:row.done?0:null})).filter(row=>row.text.trim())});
 if(kind==='notes')put('newtab:v2:notes',{version:1,notes:rows('notes','addedNotes','note:').map((row,index)=>({id:stableId(row.id,index),title:String(row.title||''),content:list(row.contentPatches||(row.contentPatch?[row.contentPatch]:[])).reduce((raw,p)=>raw.slice(0,p.start)+p.insert+raw.slice(p.start+p.remove),plain(row.content)),color:'neutral',pinned:!!row.pinned,open:false,rect:{x:72,y:100,width:380,height:420},attachments:[],createdAt:0,updatedAt:0,revision:{time:0,client:'xtab-migration'}})),deleted:[]});
 if(kind==='daysMatter'){
  const date=day(saved.target??old.target??old.date);if(date){const id='legacy-countdown';put('newtab:v2:countdowns',{version:1,events:[{id,title:String(old.title||old.name||item.name||'值得期待的一天'),date,repeat:old.repeat==='year'?'yearly':'none',color:'amber',createdAt:0}],selectedId:id});}
 }
 if(kind==='clock')put('newtab:v2:clock',{version:1,mode:'clock',style:'digital',hour12:false,showSeconds:saved.seconds??data.showSecond??false,background:null});
 if(kind==='worldClock'){
  const cities={"UTC":"utc","Pacific/Kiritimati":"kiritimati","Pacific/Apia":"apia","Pacific/Tongatapu":"nuku-alofa","Pacific/Chatham":"chatham","Pacific/Auckland":"auckland","Australia/Darwin":"darwin","Australia/Adelaide":"adelaide","Australia/Eucla":"eucla","Australia/Perth":"perth","Australia/Brisbane":"brisbane","Australia/Sydney":"sydney","America/Caracas":"caracas","America/Bogota":"bogota","America/Santiago":"santiago","America/Lima":"lima","America/Argentina/Buenos_Aires":"buenos-aires","America/Sao_Paulo":"sao-paulo","America/Mexico_City":"mexico-city","America/Toronto":"toronto","America/Vancouver":"vancouver","Pacific/Honolulu":"honolulu","America/Anchorage":"anchorage","America/Denver":"denver","America/Los_Angeles":"los-angeles","America/Chicago":"chicago","America/New_York":"new-york","Africa/Casablanca":"casablanca","Africa/Lagos":"lagos","Africa/Nairobi":"nairobi","Africa/Johannesburg":"johannesburg","Africa/Cairo":"cairo","Atlantic/Reykjavik":"reykjavik","Europe/Helsinki":"helsinki","Europe/Athens":"athens","Europe/Zurich":"zurich","Europe/Lisbon":"lisbon","Europe/Madrid":"madrid","Europe/Rome":"rome","Europe/Berlin":"berlin","Europe/Paris":"paris","Europe/London":"london","Europe/Istanbul":"istanbul","Europe/Moscow":"moscow","Asia/Riyadh":"riyadh","Asia/Jerusalem":"jerusalem","Asia/Tehran":"tehran","Asia/Dubai":"dubai","Asia/Kabul":"kabul","Asia/Colombo":"colombo","Asia/Karachi":"karachi","Asia/Dhaka":"dhaka","Asia/Kathmandu":"kathmandu","Asia/Kolkata":"delhi","Asia/Manila":"manila","Asia/Jakarta":"jakarta","Asia/Ho_Chi_Minh":"hanoi","Asia/Bangkok":"bangkok","Asia/Singapore":"singapore","Asia/Seoul":"seoul","Asia/Tokyo":"tokyo","Asia/Hong_Kong":"hong-kong","Asia/Shanghai":"beijing"};
  const zones=list(saved.zones??(list(data.worldClock).length?list(data.worldClock).map(city=>city.code):data.zones));
  if(zones.length)put('newtab:v2:world-clock',{version:1,ids:[...new Set(zones.map(zone=>cities[zone]).filter(Boolean))].slice(0,4)});
 }
 if(kind==='pandaHabits'&&Array.isArray(saved.state?.items)){
  const state=saved.state,dates=Object.keys(object(state.days)).filter(day).sort(),from=dates[0]||new Date().toISOString().slice(0,10),ids=new Map(state.items.map((row,index)=>[row.id,stableId(row.id,index)])),completions={};
  for(const [date,done] of Object.entries(object(state.days)))if(day(date))for(const id of list(done))if(ids.has(id)){const key=ids.get(id);(completions[key]||={})[date]=Date.parse(date+'T00:00:00Z');}
  put('newtab:v2:habits',{version:1,habits:state.items.map((row,index)=>({id:ids.get(row.id),title:row.name,color:['blue','purple','orange','pink','teal'][index%5],createdAt:0,archivedOn:null,showInTodo:true,schedules:[{from,weekdays:[1,2,3,4,5,6,7],showInTodo:true}]})),completions});
 }
 return result;
}

/** 无等价原生结构的已保存业务数据继续使用原脚本，避免仅备份却在界面中消失。 */
export function canMigrateBuiltinData(item){
 const config=object(item?.config),saved=object(config.scriptStorage),kind=config.builtinTemplate,state=saved.state;
 if(!Object.keys(saved).length)return true;
 // 自定义词库、TXT 正文及页码、原创动画、随机结果、旧棋局/灯阵与参考实现结构不同。
 if(['pandaWords','pandaBooks','pandaAnimation','pandaRandom','pandaGames','pandaBoard'].includes(kind))return false;
 if(kind==='pandaWoodfish'){
  const now=new Date(),today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
  return !!state&&Number.isSafeInteger(state.total)&&state.total>=0&&Object.entries(object(state.days)).every(([date,count])=>date===today&&Number.isSafeInteger(count)&&count>=0&&count<=state.total);
 }
 return true;
}
