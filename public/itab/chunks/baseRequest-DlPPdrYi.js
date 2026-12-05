import defaults from './native-defaults.js';
// 本地目录保持离线；热搜仅通过宿主调用自有后端，不访问平台接口。
const sites=defaults.navConfig.flatMap(group=>group.children.flatMap(item=>item.children||[item])).filter(item=>item.url&&item.type==='icon');
const widgets=Object.entries({notes:'备忘录',todo:'待办事项',calendar:'日历',clock:'时钟',countdown:'下班倒计时',daysMatter:'倒数日',calculator:'计算器',timestamp:'时间戳',eat:'今天吃什么',worldClock:'世界时钟','2048':'2048',dino:'小恐龙'}).map(([component,name])=>({component,name,type:'component',size:'2x2',_id:component,description:'本地组件',downloadCount:0}));
const hotResponses=new Map(),hotPending=new Map();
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
 if(path==='/tomato/audio/list')return {data:[]};
 if(path==='/widget/list'||path==='/widget/random')return page(widgets.filter(item=>!query.name||item.name.includes(query.name)),query);
 if(path==='/tg/app/add'||path==='/widget/downCount')return {data:[],count:0};
 throw Error('此在线内容尚未接入云创未来服务');
}
/** 同时兼容 axios(config) 与 axios.get/post 的原版调用形式。 */
export const b=Object.assign(config=>local(config.url,config),{get:local,post:(path,_body,options)=>local(path,options),put:local,delete:local});
