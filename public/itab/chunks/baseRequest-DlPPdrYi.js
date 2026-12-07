// 本地目录保持离线；热搜与壁纸仅通过宿主调用自有后端，扩展内壁纸列表可直连公开源。
const desktop=globalThis.__XTAB_DESKTOP||{navConfig:[]};
const sites=(Array.isArray(desktop.navConfig)?desktop.navConfig:[]).flatMap(group=>(group.children||[]).flatMap(item=>item.children||[item])).filter(item=>item.url&&item.type==='icon');
// 组件名称与描述由服务端目录下发，本地只保留可离线运行的组件标识。
const legacyWidgets=['notes','todo','calendar','clock','countdown','daysMatter','calculator','timestamp','eat','worldClock','2048','dino'];
const componentCatalog=Array.isArray(globalThis.__XTAB_CATALOG)?globalThis.__XTAB_CATALOG:[];
const widgets=legacyWidgets.map(id=>componentCatalog.find(item=>item.id===id)).filter(Boolean).map(item=>({component:item.id,name:item.name,type:'component',size:item.size||'2x2',_id:item.id,description:item.description||'本地组件',downloadCount:0}));
const hotResponses=new Map(),hotPending=new Map();
const extension=!!globalThis.chrome?.runtime?.id;
const wallpaperIcon='/itab/setting/icon_wallpaper.svg';
const commonsCategories=[{name:'精选',id:''},{name:'自然',id:'nature'},{name:'城市',id:'city'},{name:'太空',id:'space'},{name:'动物',id:'animal'},{name:'极简',id:'minimal'}];
const commonsCache=new Map();
const wallpaperCategories=[{name:'精选合集',source:'mixed',icon:'/itab/setting/icon-wallpaper-mixed.svg'},{name:'开源图库',source:'commons',icon:'/itab/setting/icon-wallpaper-commons.svg'},{name:'摄影图库',source:'picsum',icon:'/itab/setting/icon-wallpaper-picsum.svg'},{name:'必应壁纸',source:'bing',icon:'/itab/setting/icon-wallpaper-bing.svg'},{name:'官方壁纸',source:'video',type:'2',icon:'/itab/setting/icon-wallpaper-video.svg'},{name:'Wallhaven',source:'wallhaven',icon:'/itab/setting/icon-wallpaper-wallhaven.svg'}];
const wallhavenCategories=[{label:'热门',id:''},{label:'4K',id:'4k'},{label:'风景',id:'landscape'},{label:'自然',id:'nature'},{label:'日漫',id:'anime'},{label:'极简',id:'minimal'},{label:'图案',id:'pattern'},{label:'Cosplay',id:'cosplay'}];
/** 数值热度统一换算为一位小数的万，缺失值保持空白，非数值标签保留原意。 */
function formatHotValue(value){
 const text=String(value??'').replace(/热度/g,'').trim();
 if(!text)return '';
 const match=text.replace(/[,，\s]/g,'').match(/^(\d+(?:\.\d+)?)\s*([万亿]?)$/);
 if(!match)return text;
 const amount=Number(match[1])*(match[2]==='亿'?10000:match[2]==='万'?1:0.0001);
 return Number.isFinite(amount)?amount.toFixed(1)+'万':text;
}
/** 同窗口共享短缓存和在途请求，避免多个卡片、悬停切换重复请求。 */
async function hotRequest(path,refresh){
 const hit=hotResponses.get(path);if(!refresh&&hit?.until>Date.now())return hit.value;
 if(hotPending.has(path))return hotPending.get(path);
 const task=(async()=>{
  let value;try{value=await window.__XTAB_SERVICE('native',{path});}
  catch{value={data:[],status:'unavailable',message:'热搜请求失败，请稍后重试',updatedAt:null};}
  if(hotResponses.size>=16)hotResponses.delete(hotResponses.keys().next().value);
  hotResponses.set(path,{value,until:Date.now()+(value.status==='ok'?60000:10000)});return value;
 })();
 hotPending.set(path,task);try{return await task;}finally{hotPending.delete(path);}
}
/** 为原版分页列表保持 count / data 协议，分页不会重复返回整份目录。 */
function page(items,query){const size=Math.min(Number(query.size)||16,100),start=((Number(query.page)||1)-1)*size;return {data:items.slice(start,start+size),count:items.length};}
/** 壁纸操作只走宿主固定动作，文件上传另走结构化消息。 */
function wall(action,params={}){return window.__XTAB_SERVICE('wallpaper',{action,...params});}
/** 扩展内直连公开源；网页版没有 CORS 权限，统一走自有后端代理。 */
async function publicJson(url){
 const response=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw Error('壁纸数据源暂不可用');
 return response.json();
}
/** 必应官方接口只提供最近八天，必须如实返回有限条数。 */
function bingItems(images){return (Array.isArray(images)?images:[]).map((image,index)=>{
 const raw='https://www.bing.com'+(image.url||'');
 return {_id:'bing-'+(image.startdate||index),raw,thumb:raw+'&w=360&h=202',name:image.title||image.enddate||'必应壁纸',type:1};
}).filter(item=>item.raw.startsWith('https://www.bing.com/th?'));}
async function bingList(query){
 // 必应只提供最近 8 天且接口没有翻页参数：第一页返回全部，后续页返回空，
 // 否则列表组件会把同一批图片不断追加，看起来像在循环。
 const page=Math.max(1,Number(query.page)||1);
 if(page>1)return {status:'ok',data:[],count:8,message:null};
 if(extension){
  try{
   const data=await publicJson('https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=zh-CN');
   const items=bingItems(data.images);
   return {status:items.length?'ok':'unavailable',data:items,count:items.length,message:items.length?null:'必应壁纸暂不可用'};
  }catch{/* 网络失败时回落到自有后端。 */}
 }
 return wall('bing',{page:1,size:8});
}
/** 必应今日卡片与列表共用同一公开接口。 */
window.__XTAB_BING_TODAY=()=>bingToday();
async function bingToday(){
 if(extension){
  try{
   const data=await publicJson('https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1&mkt=zh-CN');
   const item=bingItems(data.images)[0];
   if(item)return {fullSrc:item.raw,urlbase:item.raw.replace('https://www.bing.com','').replace(/_1920x1080\.jpg.*$/,''),copyright:item.name,enddate:item.name,title:item.name,status:'ok'};
  }catch{/* 使用自有后端。 */}
 }
 return wall('bingToday');
}
/** 原版分类 ID 兼容到 Wallhaven 固定查询，禁止把任意字符串拼到上游。 */
function wallhavenCategory(value){
 const id=String(value||'').toLowerCase();
 if(id.startsWith('id:'))return ({'2278':'minimal','1':'anime','12757':'cosplay','869':'pattern','711':'landscape','37':'nature','65348':'4k'})[id.slice(3)]||'';
 return ['4k','anime','people','general','landscape','nature','minimal','pattern','cosplay'].includes(id)?id:'';
}
function wallhavenQuery(query){
 const category=wallhavenCategory(query.q);
 const parts=['purity=100','page='+Math.max(1,Math.min(Number(query.page)||1,1000))];
 parts.push(category==='4k'?'categories=111&atleast=3840x2160':category==='anime'?'categories=010&atleast=1920x1080':category==='people'?'categories=001&atleast=1920x1080':category==='general'?'categories=100&atleast=1920x1080':category?`categories=111&q=${encodeURIComponent(category==='minimal'?'minimalism':category)}&atleast=1920x1080`:'categories=111&atleast=1920x1080');
 const random=query.sortKey==='random';
 parts.push(random?'sorting=random&seed='+String(query._t||Date.now()).replace(/\D/g,'').slice(-9):'sorting=toplist');
 return {category,random,qs:parts.join('&')};
}
/** Wallhaven 公开 SFW 榜单，图片直接由第三方 CDN 展示。 */
function wallhavenItems(data,random){
 const items=[];
 for(const image of Array.isArray(data?.data)?data.data:[]){
  const raw=String(image.path||''),thumb=String(image.thumbs?.large||image.thumbs?.original||'');
  if(!raw.startsWith('https://w.wallhaven.cc/full/'))continue;
  items.push({_id:String(image.id||''),raw,thumb,name:String(image.resolution||'Wallhaven'),type:1});
 }
 return {status:items.length?'ok':'unavailable',data:items,count:random?items.length:(Number(data?.meta?.total)||items.length),message:items.length?null:'Wallhaven 暂不可用'};
}
const wallhavenCache=new Map();
/** Wikimedia Commons 无需 Key，浏览器带 origin=* 即可跨域；只取位图与上传站原图。 */
function commonsList(query){
 const page=Math.max(1,Math.min(1000,Math.trunc(Number(query.page)||1))),size=Math.min(Math.max(Math.trunc(Number(query.size)||16),1),24);
 const topic=String(query.category??query.q??''),keyword=(commonsCategories.some(item=>item.id===topic)?topic:'landscape')+' filetype:bitmap';
 const qs=new URLSearchParams({action:'query',format:'json',origin:'*',generator:'search',gsrsearch:keyword,gsrnamespace:'6',gsrlimit:String(size),gsroffset:String((page-1)*size),prop:'imageinfo',iiprop:'url|size|mime',iiurlwidth:'480'});
 const key=qs.toString(),cached=commonsCache.get(key);
 if(cached&&Date.now()-cached.at<300000)return cached.value;
 const result=publicJson('https://commons.wikimedia.org/w/api.php?'+qs).then(data=>{
  const items=Object.values(data?.query?.pages||{}).map(entry=>{
   const info=(entry.imageinfo||[])[0],raw=String(info?.url||'');
   if(!info||!/^image\/(jpeg|png|webp)$/.test(String(info.mime||'')))return null;
   if(!raw.startsWith('https://upload.wikimedia.org/'))return null;
   return {_id:'commons-'+entry.pageid,raw,thumb:String(info.thumburl||raw),name:String(entry.title||'').replace(/^File:/i,'').replace(/\.[a-z0-9]+$/i,''),type:1};
  }).filter(Boolean);
  return {status:items.length?'ok':'unavailable',data:items,count:(page-1)*size+items.length+(items.length===size?1:0),message:items.length?null:'暂无图片'};
 }).catch(()=>({status:'unavailable',data:[],count:0,message:'开源图库暂不可用'}));
 if(commonsCache.size>40)commonsCache.clear();
 commonsCache.set(key,{at:Date.now(),value:result});
 return result;
}
async function wallhavenList(query){
 const mapped=wallhavenQuery(query),cacheKey=mapped.qs;
 // 匿名访问限速很低，同一页五分钟内复用结果，滚动与来回切换不再打上游。
 const cached=wallhavenCache.get(cacheKey);
 if(cached&&Date.now()-cached.at<300000)return cached.value;
 const remember=value=>{if(wallhavenCache.size>40)wallhavenCache.clear();wallhavenCache.set(cacheKey,{at:Date.now(),value});return value;};
 if(extension){
  try{return remember(wallhavenItems(await publicJson('https://wallhaven.cc/api/v1/search?'+mapped.qs),mapped.random));}catch{/* 回落到自有后端。 */}
 }
 try{
  const result=await wall('wallhaven',{page:query.page,size:Math.min(Number(query.size)||24,48),category:mapped.category,sort:query.sortKey,seed:String(query._t||'').replace(/\D/g,'').slice(-9)});
  return remember(result);
 }catch{
  // 服务端上游不可达时使用初始化配置中的固定榜单快照，保持列表可用且来源可辨。
  try{
   const snapshot=globalThis.__XTAB_WALLHAVEN;
   const items=(Array.isArray(snapshot?.data)?snapshot.data:[]).filter(item=>String(item?.raw||'').startsWith('https://w.wallhaven.cc/full/'));
   return remember({status:items.length?'ok':'unavailable',data:items,count:items.length,source:'wallhaven-snapshot',message:items.length?null:'Wallhaven 暂不可用'});
  }catch{return {status:'unavailable',data:[],count:0,message:'Wallhaven 数据源暂不可用'};}
 }
}
/** 原版纯色卡片需要 gradient/deg 结构，把后端保存的 CSS 渐变还原。 */
function gradientFields(value){
 const match=String(value||'').match(/^linear-gradient\((-?\d+)deg,\s*(.+)\)$/);
 if(!match)return {};
 const gradient=match[2].split(',').map(part=>{const item=part.trim().match(/^(\S+)\s+(\d+(?:\.\d+)?)%$/);return item?{color:item[1],pos:Number(item[2])}:null;}).filter(Boolean);
 return gradient.length?{deg:Number(match[1]),gradient}:{};
}
/** 从图片地址判断收藏来源，未知地址不伪造来源。 */
function wallpaperSource(raw){
 try{
  const url=new URL(raw);
  if(/(^|\.)bing\.com$/.test(url.hostname)&&url.pathname==='/th')return 'bing';
  if(url.hostname==='picsum.photos'&&/^\/id\/\d+\/\d+\/\d+$/.test(url.pathname))return 'picsum';
  if(url.hostname==='upload.wikimedia.org')return 'commons';
  if(/(^|\.)wallhaven\.cc$/.test(url.hostname))return 'wallhaven';
  if(url.hostname==='api.ycwlsoft.com'&&url.pathname.startsWith('/app/xtab/wallpapers/images/'))return 'custom';
 }catch{}
 return '';
}
/** 自定义壁纸资产 ID 只接受公开接口路径，不接受任意 URL。 */
function customAssetId(raw){
 try{const url=new URL(raw);const match=url.pathname.match(/^\/app\/xtab\/wallpapers\/images\/([0-9a-f]{32})$/);return url.hostname==='api.ycwlsoft.com'&&match?match[1]:'';}catch{return '';}
}
async function wallpaperLike(query){
 if(query.event==='unlike')return wall('unfavorite',{id:String(query._id||query.id||'')});
 const raw=String(query.raw||''),thumb=String(query.thumb||raw),type=String(query.type||'1');
 if(type==='3'||raw.startsWith('linear-gradient('))return wall('favorite',{source:'color',name:String(query.name||'纯色壁纸'),type:3,raw,thumb});
 const source=wallpaperSource(raw);
 if(!source)throw Error('此壁纸来源暂不支持收藏');
 return wall('favorite',{source,id:source==='custom'?customAssetId(raw):'',name:String(query.name||'壁纸'),type:Number(type)||1,raw,thumb});
}
async function local(path,options={}){
 path='/'+path.replace(/^\//,'');
 const query=options.params||{};
 if(path==='/api/getLocation')return {status:1,data:null};
 if(path==='/yiyan/random')return {data:{hitokoto:'把每一天，过成自己喜欢的样子。',from:'本地短句'}};
 if(path==='/itab/todayMovie')return {data:{mov_title:'电影服务未接入',mov_rating:'',mov_text:'',bgColor:'18334d'}};
 if(path==='/website/list')return page(sites.filter(item=>!(query.keyword||query.name)||item.name.includes(query.keyword||query.name)),query);
 if(path==='/website/info')return {data:sites.find(item=>{try{return new URL(item.url).hostname===new URL(query.url).hostname;}catch{return false;}})||{type:0,icon:[]}};
 if(path==='/api/top/category'||path==='/api/top/list'){
  // 仅构造已允许的参数；网络错误转换为界面状态，避免异步加载未处理异常。
  const params=new URLSearchParams();
  if(path.endsWith('/list')){params.set('id',String(query.id||''));params.set('size',String(query.size||50));}
  const result=await hotRequest(path+(params.size?'?'+params:''),Boolean(query.refresh));
  // 卡片与详情共用显示格式，不改写服务原始响应或缓存。
  return path.endsWith('/list')?{...result,data:(result.data||[]).map(item=>({...item,hotValue:formatHotValue(item.hotValue)}))}:result;
 }
 if(path==='/wallpaper/category')return {data:wallpaperCategories,status:'ok'};
 if(path==='/wallpaper/main-category')return {data:commonsCategories};
 if(path==='/wallhaven/category')return {data:wallhavenCategories};
 if(path==='/wallpaper/list')return commonsList(query);
 if(path==='/wallpaper/video/list'){
  // 官方壁纸由管理员上传到自有后端，列表公开可读；失败时返回空列表而不是抛错。
  try{
   const result=await wall('official',{page:query.page,size:query.size});
   const data=Array.isArray(result.data)?result.data:[];
   return {data,count:Number(result.count)||data.length,status:data.length?'ok':'unavailable',message:data.length?null:'暂无官方壁纸'};
  }catch{return {data:[],count:0,status:'unavailable',message:'官方壁纸暂不可用'};}
 }
 if(path==='/wallpaper/video/use')return {data:null};
 if(path==='/wallpaper/use')return {data:null};
 if(path==='/wallpaper/random')return {data:null,status:'unavailable',message:'随机壁纸暂未接入'};
 if(path==='/wallpaper/unsplash'||path==='/wallpaper/unsplash/category')return {data:[],count:0,status:'unavailable'};
 if(path==='/wallpaper/collect/exists')return {data:{exists:false}};
 if(path==='/wallpaper/collect/list'){try{const result=await wall('favorites',{page:query.page,size:query.size});return {...result,data:(result.data||[]).map(row=>String(row.type)==='3'?{...row,...gradientFields(row.raw)}:row)};}catch{return {data:[],count:0,status:'unavailable',message:'登录后可查看壁纸收藏'};}}
 if(path==='/wallpaper/like')return wallpaperLike(query);
 if(path==='/wallpaper/wallhaven')return wallhavenList(query);
 if(path==='/bing/list')return bingList(query);
 if(path==='/bing/today'||path==='/api/bing/today')return bingToday();
 if(path==='/tomato/audio/list')return {data:[]};
 if(path==='/widget/list'||path==='/widget/random')return page(widgets.filter(item=>!query.name||item.name.includes(query.name)),query);
 if(path==='/tg/app/add'||path==='/widget/downCount')return {data:[],count:0};
 throw Error('此在线内容尚未接入云创未来服务');
}
/** 同时兼容 axios(config) 与 axios.get/post 的原版调用形式。 */
export const b=Object.assign(config=>local(config.url,config),{get:local,post:(path,_body,options)=>local(path,options),put:local,delete:local});
