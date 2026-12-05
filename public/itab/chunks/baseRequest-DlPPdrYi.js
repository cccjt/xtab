import defaults from './native-defaults.js';
// 原版内容服务不发送任何网络请求；仅本地目录可用，在线功能明确返回不可用。
const sites=defaults.navConfig.flatMap(group=>group.children.flatMap(item=>item.children||[item])).filter(item=>item.url&&item.type==='icon');
const widgets=Object.entries({notes:'备忘录',todo:'待办事项',calendar:'日历',clock:'时钟',countdown:'下班倒计时',daysMatter:'倒数日',calculator:'计算器',timestamp:'时间戳',eat:'今天吃什么',worldClock:'世界时钟','2048':'2048',dino:'小恐龙'}).map(([component,name])=>({component,name,type:'component',size:'2x2',_id:component,description:'本地组件',downloadCount:0}));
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
 if(path.includes('/top/')||path==='/tomato/audio/list')return {data:[]};
 if(path==='/widget/list'||path==='/widget/random')return page(widgets.filter(item=>!query.name||item.name.includes(query.name)),query);
 if(path==='/tg/app/add'||path==='/widget/downCount')return {data:[],count:0};
 throw Error('此在线内容尚未接入云创未来服务');
}
/** 同时兼容 axios(config) 与 axios.get/post 的原版调用形式。 */
export const b=Object.assign(config=>local(config.url,config),{get:local,post:(path,_body,options)=>local(path,options),put:local,delete:local});
