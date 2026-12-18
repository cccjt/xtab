// ==UserScript==
// @name 天气
// @description 原版天气卡片与详情，支持城市查询、自动定位、逐小时和七日预报
// @category 生活
// @size 2x4
// @version 1.3.11
// @author 云创未来
// @require vue3
// ==/UserScript==

/* global GM_addStyle, GM_closeDetail, GM_fetch, GM_getLocation, GM_info, GM_onDetailClose, GM_onDispose, GM_onLayoutChange, GM_onViewChange, GM_openDetail, GM_setDetailData, GM_setDetailFullscreen, GM_openURL, GM_poll, GM_readFile, GM_cloudStorage, Vue, root */

(async()=>{
"use strict";
const {createVNode:vnode,ref,onMounted:mounted,onUnmounted:unmounted}=Vue;
const assetMap=new Map();
const assetURL=path=>assetMap.get(path)||path;
// 复用现有固定资源中的天气代码中文描述及本地图标映射。
function weatherCondition(e,t=!0,n){let r=t?`day`:`night`,i={0:[`晴`,`clear-${r}`],1:[`少云`,`partly-cloudy-${r}`],2:[`多云`,`partly-cloudy-${r}`],3:[`阴`,`overcast`],45:[`雾`,`fog`],48:[`雾凇`,`fog`],51:[`毛毛雨`,`drizzle`],53:[`毛毛雨`,`drizzle`],55:[`毛毛雨`,`drizzle`],56:[`冻毛毛雨`,`sleet`],57:[`冻毛毛雨`,`sleet`],61:[`小雨`,`rain`],63:[`中雨`,`rain`],65:[`大雨`,`rain`],66:[`冻雨`,`sleet`],67:[`冻雨`,`sleet`],71:[`小雪`,`snow`],73:[`中雪`,`snow`],75:[`大雪`,`snow`],77:[`米雪`,`snow`],80:[`阵雨`,`partly-cloudy-${r}-rain`],81:[`阵雨`,`partly-cloudy-${r}-rain`],82:[`强阵雨`,`partly-cloudy-${r}-rain`],85:[`阵雪`,`snow`],86:[`强阵雪`,`snow`],95:[`雷阵雨`,`thunderstorms-rain`],96:[`雷雨伴冰雹`,`hail`],97:[`强雷暴`,`thunderstorms-rain`],99:[`雷雨伴冰雹`,`hail`]},[a,o]=(e==null?null:i[e])??[`天气未知`,`not-available`];return{label:n?.trim()||a,icon:assetURL(`assets/${o}.svg`)}}

/** 只接受明确的经纬度，城市 ID 不能充当坐标或请求地址。 */
function weatherCoordinates(value){
 if(typeof value!=='string'||!/^[-+]?\d+(?:\.\d+)?,[-+]?\d+(?:\.\d+)?$/.test(value))return null;
 const [longitude,latitude]=value.split(',').map(Number);
 return Number.isFinite(longitude)&&Number.isFinite(latitude)&&Math.abs(longitude)<=180&&Math.abs(latitude)<=90?{longitude,latitude}:null;
}
/** 自有服务的城市字段转换为 xTab 城市选择器格式。 */
function cityShape(city){
 if(!city||typeof city!=='object')return null;
 const coords=`${city.longitude},${city.latitude}`;if(!weatherCoordinates(coords))return null;
 return {id:String(city.id??coords),name:city.name||'所选城市',adm1:city.admin1||'',adm2:'',country:city.country||'',coords,label:[city.name,city.admin1,city.country].filter(Boolean).join(' · ')};
}
const value=n=>typeof n==='number'&&Number.isFinite(n)?Math.round(n*10)/10:'—';
// 原版背景按和风条件组选择，图标与中文描述复用本地已有的官方天气代码表。
function condition(code,isDay=true){const data=weatherCondition(code,isDay);return {...data,code:code===0?'100':[1,2].includes(code)?'101':code===3?'104':[45,48].includes(code)?'500':code>=95?'302':code>=71&&code<=77||[85,86].includes(code)?'400':code>=51&&code<=82?'305':''};}
/** 服务端风速单位为 km/h，按蒲福风级阈值换算，不把风速误作风级。 */
function wind(speed){if(typeof speed!=='number'||!Number.isFinite(speed)||speed<0)return '—';return [1,6,12,20,29,39,50,62,75,89,103,118,Infinity].findIndex(limit=>speed<limit);}
function direction(degrees){return typeof degrees==='number'&&Number.isFinite(degrees)?['北','东北','东','东南','南','西南','西','西北'][Math.round(((degrees%360)+360)%360/45)%8]+'风':'—';}
/** 保留真实缺失状态；空气质量、降水和预报没有数据时不合成数值。 */
function weatherShape(data){
 const current=data?.current;if(!current||!Number.isFinite(current.temperature))throw Error('天气暂不可用');
 const zone=data.timezone||'Asia/Shanghai';
 const time=input=>{if(!input||!Number.isFinite(Date.parse(input)))return '—';try{return new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(input));}catch{return '—';}};
 const info=condition(current.weatherCode,current.isDay),forecast=Array.isArray(data.forecast)?data.forecast:[];
 return {source:data.source||'Open-Meteo',status:'ok',moment:current.isDay===false?'n':'d',updateTime:Number.isFinite(Date.parse(data.updatedAt))?Date.parse(data.updatedAt):null,
  now:{tmp:value(current.temperature),feelsLike:value(current.feelsLike),visibility:value(current.visibility),windSpeed:value(current.windSpeed),cond_code:info.code,cond_txt:info.label,iconSrc:info.icon,hum:value(current.humidity),pres:value(current.pressure),pcpn:value(current.precipitationAmount),wind_dir:direction(current.windDirection),wind_sc:wind(current.windSpeed)},
  daily_forecast:forecast.map(day=>{const info=condition(day.weatherCode);return {date:day.date,tmp_min:value(day.low),tmp_max:value(day.high),cond_code_d:info.code,cond_txt_d:info.label,iconSrc:info.icon,wind_sc:wind(day.windSpeed)};}),
  hourly:(Array.isArray(data.hourly)?data.hourly:[]).map(hour=>{const info=condition(hour.weatherCode,hour.isDay);return {fxTime:time(hour.time),temp:typeof hour.temperature==='number'?hour.temperature:null,text:info.label,icon:info.code,iconSrc:info.icon,pop:hour.precipitationProbability??null,pcpn:hour.precipitationAmount??null,windSpeed:typeof hour.windSpeed==='number'?hour.windSpeed:null,wind_sc:wind(hour.windSpeed),wind_dir:direction(hour.windDirection)};}),
  air_now_city:{qlty:'暂无',aqi:'—'},sun:{rise:time(forecast[0]?.sunrise),set:time(forecast[0]?.sunset)},rain:null,lifestyle:[]};
}

/** 卡片温度取整以适配窄列；缺失值不能被 Number 转成零。 */
function compactTemperature(number){return typeof number==='number'&&Number.isFinite(number)?Math.round(number):'—';}
/** 多日温度条共用一个刻度，只有完整数值才绘制。 */
function temperatureRange(day,days){
 const numbers=days.flatMap(item=>[item.tmp_min,item.tmp_max]).filter(n=>typeof n==='number'&&Number.isFinite(n));
 if(!numbers.length||![day.tmp_min,day.tmp_max].every(n=>typeof n==='number'&&Number.isFinite(n)))return null;
 const min=Math.min(...numbers),span=Math.max(1,Math.max(...numbers)-min);
 return {left:100*(day.tmp_min-min)/span,width:Math.max(2,100*(day.tmp_max-day.tmp_min)/span)};
}

/** 最近城市的天气摘要只留在内存，持久化时仅提取城市选择。 */
function recentWeatherCities(previous,current){
 const rows=[current,...(Array.isArray(previous)?previous:[])],seen=new Set(),result=[];
 for(const row of rows){
  const location=row?.location;if(!weatherCoordinates(location?.coords)||seen.has(location.coords))continue;
  seen.add(location.coords);
  result.push({location:{...location},now:{tmp:row.now?.tmp??'—',cond_txt:row.now?.cond_txt||'暂无天气',iconSrc:row.now?.iconSrc||assetURL('assets/not-available.svg')},daily_forecast:(row.daily_forecast||[]).slice(0,1).map(day=>({tmp_min:day.tmp_min??'—',tmp_max:day.tmp_max??'—'}))});
  if(result.length>=6)break;
 }
 return result;
}

// 保留原版 Tabler / Lucide 图标路径，使用沙箱注入的 Vue 渲染。
function createIcon(kind, name, label, nodes){return {props:['size','stroke-width'],setup(props){return ()=>Vue.h('svg',{width:props.size||24,height:props.size||24,viewBox:'0 0 24 24',fill:kind==='filled'?'currentColor':'none',stroke:kind==='filled'?'none':'currentColor','stroke-width':props['stroke-width']||2,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},nodes.map(([tag,attrs])=>Vue.h(tag,attrs)));}};}
const Refresh=createIcon("outline","refresh","Refresh",[["path",{d:"M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4",key:"svg-0"}],["path",{d:"M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4",key:"svg-1"}]]);
const Search=createIcon("outline","search","Search",[["path",{d:"M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0",key:"svg-0"}],["path",{d:"M21 21l-6 -6",key:"svg-1"}]]);
const Close=createIcon("outline","x","X",[["path",{d:"M18 6l-12 12",key:"svg-0"}],["path",{d:"M6 6l12 12",key:"svg-1"}]]);
const Calendar=createIcon("outline","calendar","Calendar",[["path",{d:"M4 7a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12",key:"svg-0"}],["path",{d:"M16 3v4",key:"svg-1"}],["path",{d:"M8 3v4",key:"svg-2"}],["path",{d:"M4 11h16",key:"svg-3"}],["path",{d:"M11 15h1",key:"svg-4"}],["path",{d:"M12 15v3",key:"svg-5"}]]);
const Clock=createIcon("outline","clock-hour-3","ClockHour3",[["path",{d:"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0",key:"svg-0"}],["path",{d:"M12 12h3.5",key:"svg-1"}],["path",{d:"M12 7v5",key:"svg-2"}]]);
const Droplet=createIcon("filled","droplet-filled","DropletFilled",[["path",{d:"M10.708 2.372a2.382 2.382 0 0 0 -.71 .686l-4.892 7.26c-1.981 3.314 -1.22 7.466 1.767 9.882c2.969 2.402 7.286 2.402 10.254 0c2.987 -2.416 3.748 -6.569 1.795 -9.836l-4.919 -7.306c-.722 -1.075 -2.192 -1.376 -3.295 -.686z",key:"svg-0"}]]);
const Left=createIcon("outline","chevron-left","ChevronLeft",[["path",{d:"M15 6l-6 6l6 6",key:"svg-0"}]]);
const Right=createIcon("outline","chevron-right","ChevronRight",[["path",{d:"M9 6l6 6l-6 6",key:"svg-0"}]]);
const Eye=createIcon("outline","eye","Eye",[["path",{d:"M10 12a2 2 0 1 0 4 0a2 2 0 0 0 -4 0",key:"svg-0"}],["path",{d:"M21 12c-2.4 4 -5.4 6 -9 6c-3.6 0 -6.6 -2 -9 -6c2.4 -4 5.4 -6 9 -6c3.6 0 6.6 2 9 6",key:"svg-1"}]]);
const MapPin=createIcon("outline","map-pin","MapPin",[["path",{d:"M9 11a3 3 0 1 0 6 0a3 3 0 0 0 -6 0"}],["path",{d:"M17.657 16.657l-4.243 4.243a2 2 0 0 1-2.827 0l-4.244-4.243a8 8 0 1 1 11.314 0"}]]);
// Lucide v0.468.0 图标，ISC 许可；从已安装图标库提取，复用当前 Vue 运行时。
const Thermometer=createIcon("outline","thermometer","Thermometer",[["path",{"d":"M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z","key":"17jzev"}]]);
const Gauge=createIcon("outline","gauge","Gauge",[["path",{"d":"m12 14 4-4","key":"9kzdfg"}],["path",{"d":"M3.34 19a10 10 0 1 1 17.32 0","key":"19p75a"}]]);
const Wind=createIcon("outline","wind","Wind",[["path",{"d":"M12.8 19.6A2 2 0 1 0 14 16H2","key":"148xed"}],["path",{"d":"M17.5 8a2.5 2.5 0 1 1 2 4H2","key":"1u4tom"}],["path",{"d":"M9.8 4.4A2 2 0 1 1 11 8H2","key":"75valh"}]]);
const Sunrise=createIcon("outline","sunrise","Sunrise",[["path",{"d":"M12 2v8","key":"1q4o3n"}],["path",{"d":"m4.93 10.93 1.41 1.41","key":"2a7f42"}],["path",{"d":"M2 18h2","key":"j10viu"}],["path",{"d":"M20 18h2","key":"wocana"}],["path",{"d":"m19.07 10.93-1.41 1.41","key":"15zs5n"}],["path",{"d":"M22 22H2","key":"19qnx5"}],["path",{"d":"m8 6 4-4 4 4","key":"ybng9g"}],["path",{"d":"M16 18a4 4 0 0 0-8 0","key":"1lzouq"}]]);
const Sunset=createIcon("outline","sunset","Sunset",[["path",{"d":"M12 10V2","key":"16sf7g"}],["path",{"d":"m4.93 10.93 1.41 1.41","key":"2a7f42"}],["path",{"d":"M2 18h2","key":"j10viu"}],["path",{"d":"M20 18h2","key":"wocana"}],["path",{"d":"m19.07 10.93-1.41 1.41","key":"15zs5n"}],["path",{"d":"M22 22H2","key":"19qnx5"}],["path",{"d":"m16 6-4 4-4-4","key":"6wukr"}],["path",{"d":"M16 18a4 4 0 0 0-8 0","key":"1lzouq"}]]);
const Drops=createIcon("outline","droplets","Drops",[["path",{"d":"M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05z","key":"1ptgy4"}],["path",{"d":"M12.56 6.6A10.97 10.97 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97","key":"1sl1rz"}]]);
const Cloud=createIcon("outline","cloud","Cloud",[["path",{"d":"M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z","key":"cloud"}]]);


// 网络统一走宿主代理，校验后端信封并保留服务端的中文错误。
const API='https://api.ycwlsoft.com/xtab/widgets';
const TTL=7200000;
// 每个组件独立配置有效期；默认两小时，非法设置回退默认值。
const cacheTTL=()=>Number.isFinite(state.value.cacheTtlMs)&&state.value.cacheTtlMs>=60000?state.value.cacheTtlMs:TTL;
let locationRead=null;
function cachedLocation(){
 if(locationRead)return locationRead;
 locationRead=GM_getLocation().then(result=>{if(result?.status!=='ok'||!cityShape(result.city))throw Error('自动定位暂不可用，请选择城市');return result;}).finally(()=>{locationRead=null;});
 return locationRead;
}
const defaultLocation=cityShape({id:1815286,name:'成都',admin1:'四川',country:'中国',latitude:30.66667,longitude:104.06667});
let appDisposed=false,pollTask=null,pollKey='',requestRevision=0,app=null,pollPreferences=null,preferencesReady=false,preferencesRead=null,stopDetailClose=null;
// 未保存偏好时默认自动定位，手动城市仅作为关闭定位后的回退。
const state=ref({location:defaultLocation,manualLocation:defaultLocation,autoLocate:true,autoLocateChosen:false,now:{tmp:'—',cond_txt:'正在加载'},daily_forecast:[],hourly:[],recentCities:null,locationError:''});
const openedSnapshot=GM_info.view==='detail'?snapshotState(GM_info.detailData):null;
const useWeather=()=>state;
const weatherIsFresh=data=>Number.isFinite(data?.fetchedAt)&&Date.now()-data.fetchedAt>=0&&Date.now()-data.fetchedAt<cacheTTL();
function report(error){if(!appDisposed)state.value={...state.value,locationError:error?.message||String(error)};}
async function request(path,signal){
 const response=await GM_fetch(API+path,{headers:{'X-XTab-Client':'web'},signal,timeout:30000});
 if(!response.ok)throw Error('天气服务暂不可用（HTTP '+response.status+'）');
 const envelope=await response.json();
 if(envelope?.code!==200)throw Error(envelope?.msg||envelope?.message||'天气服务返回无效数据');
 return envelope.data;
}
// 用户选择和最近城市保存为普通 JSON；缓存天气由 GM_poll 独立管理。
/** 白名单提取城市选择，防止接口响应或最近天气摘要进入配置。 */
function cityPreference(location){
 if(!weatherCoordinates(location?.coords))return null;
 return Object.fromEntries(['id','name','adm1','adm2','country','coords','label','isAuto'].filter(key=>typeof location[key]==='string'||key==='isAuto'&&typeof location[key]==='boolean').map(key=>[key,location[key]]));
}
function preferences(value){return {location:cityPreference(value.location),manualLocation:cityPreference(value.manualLocation||value.location),autoLocate:value.autoLocate!==false,autoLocateChosen:value.autoLocateChosen===true,recentCities:(value.recentCities||[]).map(row=>({location:cityPreference(row?.location)})).filter(row=>row.location),cacheTtlMs:value.cacheTtlMs};}
// 旧偏好未记录用户是否显式选择，缺少标记时按默认开启自动定位处理。
function storedPreferences(saved){
 if(!saved||!weatherCoordinates(saved.location?.coords))return null;
 return {...preferences(saved),autoLocate:saved.autoLocateChosen===true?saved.autoLocate===true:true};
}
/** 卡片与详情通过新 openDetail 内存数据通道传递当前天气快照，只接受普通 JSON 与有效城市。 */
function snapshotState(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||!weatherCoordinates(value.location?.coords))return null;
 const recentCities=(Array.isArray(value.recentCities)?value.recentCities:[]).filter(row=>weatherCoordinates(row?.location?.coords));
 return {...value,...preferences(value),recentCities};
}
function plainState(value){try{return snapshotState(JSON.parse(JSON.stringify(value??null)));}catch{return null;}}
/** 内存快照只能补充当前城市数据，不能回滚唯一配置或恢复已删除的最近城市。 */
function applyWeatherSnapshot(snapshot){
 if(!snapshot)return false;
 if(!preferencesReady){state.value={...state.value,...snapshot,locationError:''};return true;}
 const current=state.value;
 if(snapshot.location.coords!==current.location?.coords)return false;
 const recentCities=(current.recentCities||[]).map(row=>({...recentRow(snapshot,row.location.coords),...row,location:row.location}));
 state.value={...current,...snapshot,...preferences(current),recentCities,locationError:''};
 return true;
}
// 偏好读取失败时禁止保存默认值；再次打开详情或刷新会重试读取已有城市。
async function readPreferences(){
 if(preferencesReady)return;
 if(!preferencesRead)preferencesRead=GM_cloudStorage.getItem('preferences').then(saved=>{
  if(appDisposed)return;
  const stored=storedPreferences(saved);
  if(stored)state.value={...state.value,...stored};
  preferencesReady=true;
 }).catch(error=>{throw Error('读取天气偏好失败，请重试：'+(error?.message||String(error)));}).finally(()=>{preferencesRead=null;});
 await preferencesRead;
}
let preferenceChangeRevision=0;
/** 配置通知只接受最新读取，用户切城期间不让迟到配置覆盖当前选择。 */
async function changedPreferences(){
 const revision=++preferenceChangeRevision,selectionRevision=requestRevision;
 try{
  const saved=await GM_cloudStorage.getItem('preferences');
  if(appDisposed||revision!==preferenceChangeRevision||selectionRevision!==requestRevision)return;
  const next=storedPreferences(saved)||preferences({location:defaultLocation,autoLocate:true,recentCities:[],cacheTtlMs:TTL});
  preferencesReady=true;
  if(JSON.stringify(next)===JSON.stringify(preferences(state.value)))return;
  const previous=state.value,sameCity=previous.location?.coords===next.location?.coords;
  const recentCities=next.recentCities.map(row=>({...recentRow(previous,row.location.coords),location:row.location}));
  ++requestRevision;pollTask?.stop();pollTask=null;pollKey='';
  state.value={...previous,...next,recentCities,...(sameCity?{}:{now:{tmp:'—',cond_txt:'正在加载'},daily_forecast:[],hourly:[],air_now_city:null}),locationError:''};
  await refreshWeather(state,{reuse:!next.autoLocate}).catch(report);
 }catch(error){if(!appDisposed&&revision===preferenceChangeRevision&&selectionRevision===requestRevision){preferencesReady=false;report(error);}}
}
/** 按坐标取得本实例当前城市的最近记录，用于合并最近城市列表。 */
function recentRow(value,coords){return (Array.isArray(value.recentCities)?value.recentCities:[]).find(row=>row?.location?.coords===coords);}
/** 以宿主最新记录为基础合并最近城市，避免卡片与详情用旧列表相互覆盖。 */
function mergeRecent(latest,local,{add=false,coords=local.location?.coords}={}){
 const rows=Array.isArray(latest.recentCities)?latest.recentCities:[];
 const row=recentRow(local,coords)||recentRow(local,local.location?.coords);
 if(!row)return rows;
 if(add)return recentWeatherCities(rows,row);
 return rows.some(item=>item.location?.coords===row.location?.coords)?rows.map(item=>item.location?.coords===row.location?.coords?row:item):rows;
}
/** 写入前读取宿主最新偏好：显式选择覆盖，后台刷新只更新本实例负责的内容。 */
async function persistPreferences(value,{selection=false,locate=false,addRecent=false,removeCoords=''}={}){
 if(!preferencesReady||appDisposed)return;
 const local=preferences(value);
 if(local.autoLocate){local.location=local.manualLocation;local.recentCities=local.recentCities.filter(row=>!row.location?.isAuto);addRecent=false;}
 const stored=storedPreferences(await GM_cloudStorage.getItem('preferences'));
 if(appDisposed)return;
 let next=local;
 if(removeCoords&&stored)next={...stored,recentCities:(stored.recentCities||[]).filter(row=>row.location?.coords!==removeCoords)};
 else if(stored){
  if(selection){
   // 自动定位不覆盖上次手动城市；手动选城自动退出定位并记住用户选择。
   const manualLocation=local.autoLocate?(stored.manualLocation||local.manualLocation):local.manualLocation;
   next={...stored,...preferences({...local,manualLocation,autoLocateChosen:true}),cacheTtlMs:stored.cacheTtlMs,recentCities:mergeRecent(stored,local,{add:addRecent})};
  }else if(locate&&stored.autoLocate){
   next=stored;
  }else{
   // 缓存回放与普通后台刷新保留其他实例保存的定位、城市与历史删除。
   next={...stored,recentCities:mergeRecent(stored,local)};
  }
 }
 if(!weatherCoordinates(next.location?.coords))return;
 const payload=JSON.parse(JSON.stringify(preferences(next)));
 if(JSON.stringify(payload)!==JSON.stringify(stored))await GM_cloudStorage.setItem('preferences',payload);
}
const storage={set(key,value,options={}){
 // 被动缓存回放不写设置，但明确选城或定位仍须保存。
 if(!preferencesReady||appDisposed||(options.fromCache&&!options.selection&&!options.locate))return Promise.resolve();
 return persistPreferences(value,options).catch(report);
}};
async function getCityLookup({location}){
 const result=await request('/weather/cities?q='+encodeURIComponent(location));
 const cities=Array.isArray(result)?result:result?.cities;
 if(!Array.isArray(cities))throw Error('城市服务返回无效数据');
 return {data:cities.map(city=>cityShape(city)).filter(Boolean)};
}
// 切城与定位共用代次号，过期响应不能覆盖较新的选择；失败保留旧城市及数据。
async function refreshWeather(shared,{manual,automatic,force=false,reuse=false}={}){
 await readPreferences();
 if(appDisposed)return;
 const revision=++requestRevision,previous=shared.value;
 const selection=!!manual||typeof automatic==='boolean';
 const autoLocate=manual?false:typeof automatic==='boolean'?automatic:previous.autoLocate!==false;
 const manualLocation=manual||previous.manualLocation||previous.location||defaultLocation;
 let location=manualLocation,located=false;
 if(autoLocate&&!reuse&&(!pollTask||automatic===true||force)){
  const result=await cachedLocation();
  if(appDisposed||revision!==requestRevision)return;
  location=cityShape(result?.city||{});
  if(!location)throw Error('自动定位暂不可用，请选择城市');
  location={...location,isAuto:true};located=true;
 }else if(autoLocate)location=previous.location;
 if(!weatherCoordinates(location?.coords))throw Error('请选择有效城市');
 if(appDisposed||revision!==requestRevision)return;
 const autoLocateChosen=selection||previous.autoLocateChosen===true;
 const key='weather:'+location.coords+':v1';
 if(pollTask&&pollKey===key){
  pollPreferences={manualLocation,autoLocate,autoLocateChosen,cacheTtlMs:cacheTTL()};
  shared.value={...shared.value,...pollPreferences};
  await storage.set('weather',shared.value,{selection,locate:located,addRecent:!!manual});
  await pollTask.refresh({force});
  return;
 }
 pollTask?.stop();pollKey=key;
 const resolved=location;
 pollPreferences={manualLocation,autoLocate,autoLocateChosen,cacheTtlMs:cacheTTL()};
 let pendingSelection=selection,pendingLocate=located;
 let addRecent=!!manual||(!autoLocate&&!Array.isArray(previous.recentCities));
 // 新城市请求成功前不将旧预报标记为新城市，详情显示加载状态。
 pollTask=GM_poll({
  key,interval:cacheTTL(),retryInterval:600000,
  async load({signal}){
   const coords=weatherCoordinates(resolved.coords);
   return weatherShape(await request('/weather?'+new URLSearchParams(coords),signal));
  },
  onData(data,info){
   if(appDisposed||pollKey!==key)return;
   const current={...data,location:resolved,...pollPreferences,fetchedAt:info.updatedAt,locationError:info.stale?'当前为缓存天气，正在更新':''};
   const history=shared.value.recentCities;
   const recentCities=addRecent?recentWeatherCities(history,current):(history||[]).map(row=>row.location.coords===resolved.coords?recentWeatherCities([],current)[0]:row);
   const add=addRecent;addRecent=false;shared.value={...current,recentCities};
   // 用户选择只提交一次，后续轮询不得继续覆盖其他实例的新设置。
   void storage.set('weather',shared.value,{selection:pendingSelection,locate:pendingLocate,addRecent:add,fromCache:info.fromCache===true});
   pendingSelection=false;pendingLocate=false;
  },
  onError(error){if(!appDisposed&&pollKey===key)report(error);}
 });
 try{await pollTask.refresh({force});}catch(error){if(!appDisposed&&pollKey===key)report(error);throw error;}
}
// 与原版一致的条件组和昼夜背景类，不把缺少天气当作晴天。
function weatherBackground(code,moment='d'){
 const groups={100:'sunny',101:'cloudy',104:'yin',500:'foggy',302:'thunder',400:'snow',305:'rain'};
 return groups[code]?'weather-'+groups[code]+'_'+moment:'weather-other';
}
const temp=compactTemperature;
// 复用详情的图表配置，使用 SVG 绘制同位置折线，免去整包 ECharts 依赖。
const Chart={props:['option'],setup(props){
 const host=ref(),width=ref(800),height=ref(150);let observer;
 mounted(()=>{observer=new ResizeObserver(entries=>{const box=entries[0].contentRect;width.value=Math.max(1,box.width);height.value=Math.max(1,box.height);});if(host.value)observer.observe(host.value);});
 unmounted(()=>observer?.disconnect());
 return ()=>{const option=props.option||{},series=option.series||[],count=option.xAxis?.data?.length||1,w=width.value,hgt=height.value,top=option.grid?.top??22,bottom=option.grid?.bottom??22,min=option.yAxis?.min??0,span=Math.max(1,(option.yAxis?.max??1)-min);
  const x=index=>(index+.5)*w/count,y=value=>top+(hgt-top-bottom)*(1-(value-min)/span);
  return Vue.h('div',{ref:host},[Vue.h('svg',{width:'100%',height:'100%',viewBox:`0 0 ${w} ${hgt}`,role:'img','aria-label':'天气预报趋势'},series.flatMap(line=>{
   const points=line.data.map((value,index)=>typeof value==='number'?{value,index}:null),segments=[];let segment=[];
   for(const point of points){if(point)segment.push(point);else if(!line.connectNulls&&segment.length){segments.push(segment);segment=[];}}if(segment.length)segments.push(segment);
   const color=line.lineStyle?.color||'#fff';
   return [...segments.map(points=>Vue.h('polyline',{points:points.map(point=>`${x(point.index)},${y(point.value)}`).join(' '),fill:'none',stroke:color,'stroke-width':1.6})),...points.filter(Boolean).flatMap(point=>[Vue.h('circle',{cx:x(point.index),cy:y(point.value),r:2.5,fill:line.itemStyle?.color||'#fff',stroke:line.itemStyle?.borderColor||'none','stroke-width':line.itemStyle?.borderWidth||0}),Vue.h('text',{x:x(point.index),y:y(point.value)+(line.label?.position==='bottom'?18:-10),'text-anchor':'middle',fill:line.label?.color||'#fff','font-size':12,'font-weight':500},line.label?.formatter?line.label.formatter({value:point.value}):String(point.value))])];
  }))]);
 };
}};
GM_onDispose(()=>{appDisposed=true;requestRevision++;stopDetailClose?.();pollTask?.stop();app?.unmount();});



// 交付包导出的是 createVNode；对文本和子节点提供 h 的两参数重载。
function h(type,props,children){return typeof props==='string'||typeof props==='number'||Array.isArray(props)?vnode(type,null,props):vnode(type,props,children?.__v_isVNode?[children]:children);}
// 样式单独加载，独立应用页和桌面弹窗使用同一份实现。
const icon=(component,size=16)=>h(component,{size,'stroke-width':1.5,'aria-hidden':true});
const image=(src,label,className='')=>h('img',{src:src||assetURL('assets/not-available.svg'),alt:label||'',class:className});
const show=(value,unit='')=>value==null||value==='—'?'—':`${value}${unit}`;
const dayName=(day,index)=>index===0?'今天':index===1?'明天':index===2?'后天':'周'+['日','一','二','三','四','五','六'][new Date(day.date+'T12:00:00').getDay()];

const WeatherDetail={setup(){
 const fullscreen=ref(false),shared=useWeather(),weather=ref(shared.value),recent=ref(shared.value.recentCities||recentWeatherCities([],shared.value)),busy=ref(false),error=ref(''),notice=ref(''),cities=ref([]),search=ref(false),query=ref(''),searching=ref(false),metric=ref('temp'),offset=ref(0),hourWidth=ref(980),hourHost=ref(),cityAnchor=ref(),cityInput=ref();
 // 详情状态变化通过 GM_setDetailData 同步回传，Esc、遮罩与宿主关闭也能把最新数据交给卡片。
 const syncDetailData=value=>{const data=plainState(value);if(!data||typeof GM_setDetailData!=='function')return;try{void Promise.resolve(GM_setDetailData(data)).catch(()=>{});}catch{}};
 Vue.watch(shared,value=>{weather.value=value;recent.value=value.recentCities||[];error.value=value.locationError||'';syncDetailData(value);});
 syncDetailData(shared.value);
 let request=0,searchRequest=0,timer,noticeTimer,observer,disposed=false,dragStartX=null,wheelDelta=0,wheelAt=0,hourAnim=null;
 // 结果只提交给仍处于当前城市的请求；切换失败时保留原城市及原数据。
 async function load(location,force=false,automatic){
  const id=++request;busy.value=true;error.value='';notice.value='';clearTimeout(noticeTimer);
  try{await refreshWeather(shared,{manual:location,force,automatic});if(disposed||id!==request)return;offset.value=0;
  }catch(e){if(!disposed&&id===request)error.value=e.message;}finally{if(!disposed&&id===request){weather.value=shared.value;recent.value=shared.value.recentCities||[];busy.value=false;}}
 }
 // 两小时内点击刷新只提示，不发请求；过期后才重新拉取。
 function refreshNow(){
  if(weatherIsFresh(shared.value)){notice.value='数据已是最新';clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>{notice.value='';},2000);return;}
  load(undefined,true);
 }
 // 城市查询去抖，并丢弃旧搜索响应。
 function lookup(value){query.value=value;clearTimeout(timer);const id=++searchRequest;cities.value=[];searching.value=false;
  if(value.trim().length<2)return;
  searching.value=true;timer=setTimeout(async()=>{try{const result=await getCityLookup({location:value.trim()});if(!disposed&&id===searchRequest){cities.value=result.data;searching.value=false;}}catch(e){if(!disposed&&id===searchRequest){error.value=e.message;searching.value=false;}}},250);
 }
 function select(city){search.value=false;query.value='';cities.value=[];searchRequest++;load(city);}
 // 删除历史不切换当前城市；持久化空数组，避免下次打开重新生成记录。
 function removeRecent(city){recent.value=recent.value.filter(row=>row.location.coords!==city.coords);shared.value={...shared.value,recentCities:recent.value};weather.value=shared.value;storage.set('weather',shared.value,{removeCoords:city.coords});}
 // 城市浮窗锚定切换按钮；关闭浮窗不影响天气详情及输入焦点之外的桌面。
 // 固定定位以当前 iframe 视口为边界；滚动和缩窗后重新夹紧锚点及可用高度。
 const cityPosition=ref({});
 function positionCities(){
  if(!search.value||!cityAnchor.value)return;
  const bounds=cityAnchor.value.getBoundingClientRect(),viewport=window.visualViewport;
  const width=viewport?.width||window.innerWidth,height=viewport?.height||window.innerHeight;
  const left=viewport?.offsetLeft||0,top=viewport?.offsetTop||0;
  const x=Math.max(left+8,Math.min(bounds.right-300,left+width-Math.min(300,width-16)-8));
  const y=Math.max(top+8,Math.min(bounds.bottom+10,top+Math.max(8,height-160)));
  cityPosition.value={left:x+'px',top:y+'px',maxWidth:Math.max(0,width-16)+'px',maxHeight:Math.max(0,top+height-y-8)+'px'};
 }
 function toggleCities(){search.value=!search.value;query.value='';cities.value=[];searchRequest++;clearTimeout(timer);searching.value=false;positionCities();}
 function outside(event){if(search.value&&!cityAnchor.value?.contains(event.target))search.value=false;}
 function escape(event){if(search.value&&event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();search.value=false;cityAnchor.value?.querySelector('button')?.focus();}}
 // 轻滑动与箭头同粒度：一次翻一组可见小时，位移不足 28px 视为点击。
 // 翻页只做位移：新内容从翻页方向滑入，不改变透明度，滚轮时文字不会闪一下。
 function page(step){
  const count=Math.max(4,Math.floor(hourWidth.value/61)),maxOffset=Math.max(0,(weather.value?.hourly||[]).length-count),next=Math.max(0,Math.min(maxOffset,offset.value+step));
  if(next===offset.value)return;
  const side=next>offset.value?1:-1;
  offset.value=next;
  const host=hourHost.value;
  if(!host||hourAnim||typeof host.animate!=='function')return;
  // 位移距离比原版更大，配合外层裁切形成整列滑动的手感。
  hourAnim=host.animate([{transform:`translateX(${side*48}px)`},{transform:'translateX(0)'}],{duration:220,easing:'cubic-bezier(.22,.61,.36,1)'});
  const done=()=>{hourAnim=null;};
  hourAnim.onfinish=done;hourAnim.oncancel=done;
 }
 function dragStart(event){if(event.pointerType==='mouse'&&event.button!==0)return;dragStartX=event.clientX;}
 function dragEnd(event){if(dragStartX===null)return;const delta=event.clientX-dragStartX;dragStartX=null;if(Math.abs(delta)<28)return;page(delta<0?Math.max(4,Math.floor(hourWidth.value/61)):-Math.max(4,Math.floor(hourWidth.value/61)));}
 // 滚轮按小时平移：累计 40px 走一格，静止 240ms 后重新计步。
 function wheelHours(event){
  const delta=Math.abs(event.deltaX)>Math.abs(event.deltaY)?event.deltaX:event.deltaY;
  if(!delta)return;
  event.preventDefault();
  const now=Date.now();
  if(now-wheelAt>240)wheelDelta=0;
  wheelAt=now;wheelDelta+=delta;
  if(Math.abs(wheelDelta)<40)return;
  const step=wheelDelta>0?1:-1;wheelDelta=0;page(step);
 }
 mounted(()=>{load();observer=new ResizeObserver(entries=>{hourWidth.value=entries[0].contentRect.width;});if(hourHost.value)observer.observe(hourHost.value);document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape,true);window.addEventListener('resize',positionCities);document.addEventListener('scroll',positionCities,true);window.visualViewport?.addEventListener('resize',positionCities);window.visualViewport?.addEventListener('scroll',positionCities);});
 unmounted(()=>{disposed=true;request++;searchRequest++;clearTimeout(timer);clearTimeout(noticeTimer);observer?.disconnect();document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape,true);window.removeEventListener('resize',positionCities);document.removeEventListener('scroll',positionCities,true);window.visualViewport?.removeEventListener('resize',positionCities);window.visualViewport?.removeEventListener('scroll',positionCities);});
 function button(label,component,action,extra={}){return h('button',{type:'button',title:label,'aria-label':label,onClick:action,...extra},[icon(component),extra.text||null]);}
 function metricBox(label,value,unit,component){return h('div',{class:'wx-metric'},[h('div',[icon(component,14),label]),h('p',[h('strong',show(value)),h('span',value==='—'||value==null?'':unit)])]);}
 function cityPopover(){return search.value?h('section',{class:'wx-city-search',style:cityPosition.value,id:'wx-city-popover',role:'dialog','aria-label':'切换城市'},[
  h('div',{class:'wx-city-title'},[h('label',{for:'wx-city-input'},'切换城市'),
  h('div',{class:'wx-auto-location'},[h('span','自动定位'),h('button',{type:'button',role:'switch','aria-label':'自动定位','aria-checked':shared.value.autoLocate===true,disabled:busy.value,onClick:()=>{const on=!shared.value.autoLocate;load(undefined,on,on);}},h('i'))])]),
  h('div',{class:'wx-city-input'},[icon(Search,15),h('input',{ref:cityInput,id:'wx-city-input',type:'search',name:'weather-city-query',autocomplete:'off',autocorrect:'off',autocapitalize:'off',spellcheck:false,placeholder:'输入城市、乡镇',value:query.value,onInput:e=>lookup(e.target.value)})]),
  query.value.trim()?h('div',{class:'wx-city-results','aria-live':'polite'},searching.value?'正在搜索…':cities.value.length?cities.value.map(city=>h('button',{type:'button',onClick:()=>select(city)},[icon(MapPin,15),h('span',city.label)])):query.value.trim().length>=2?'未找到城市，请换个名称重试':'请输入至少两个字'):
  h('div',{class:'wx-recent'},[h('p','最近使用'),...recent.value.map(row=>{const selected=row.location.coords===weather.value.location?.coords,day=row.daily_forecast?.[0]||{},now=row.now||{tmp:'—',cond_txt:'暂无天气',iconSrc:assetURL('assets/not-available.svg')};return h('div',{class:'wx-recent-row'},[h('button',{type:'button',class:'wx-recent-city'+(selected?' selected':''),'aria-label':'切换到'+row.location.name,onClick:()=>select(row.location)},[
   h('div',{class:'wx-recent-top'},[h('strong',`${selected?'当前城市 · ':''}${row.location.name}`),h('b',show(temp(now.tmp),'°'))]),
   h('div',{class:'wx-recent-bottom'},[h('span',[image(now.iconSrc,now.cond_txt),now.cond_txt]),h('span',`最高 ${show(temp(day.tmp_max),'°')} / 最低 ${show(temp(day.tmp_min),'°')}`)])
  ]),button('删除'+row.location.name+'的历史记录',Close,()=>removeRecent(row.location),{class:'wx-recent-remove'})]);})])
 ]):null;}
 return ()=>{
  const data=weather.value||{},now=data.now||{},location=data.location||{},days=(data.daily_forecast||[]).slice(0,7),today=days[0]||{},hours=data.hourly||[];
  const count=Math.max(4,Math.floor(hourWidth.value/61)),maxOffset=Math.max(0,hours.length-count),start=Math.min(offset.value,maxOffset),visible=hours.slice(start,start+count);
  const unit=metric.value==='temp'?'°':metric.value==='pop'?'%':'',values=visible.map(item=>typeof item[metric.value]==='number'?item[metric.value]:null),valid=values.filter(v=>v!==null);
  // 温度/降水/风速共用一条折线：数值直接标在点上，图标与时间由 DOM 网格对齐。
  const chart={animation:false,grid:{left:0,right:0,top:26,bottom:6},xAxis:{type:'category',boundaryGap:true,data:visible.map(hour=>hour.fxTime),axisLine:{show:false},axisTick:{show:false},axisLabel:{show:false}},yAxis:{type:'value',show:false,scale:true,min:valid.length?Math.min(...valid)-(metric.value==='temp'?1:0):0,max:valid.length?(Math.max(...valid)===Math.min(...valid)?Math.max(...valid)+1:Math.max(...valid)+(metric.value==='temp'?1:0)):1},series:[{type:'line',data:values,connectNulls:false,clip:false,symbol:'circle',symbolSize:5,lineStyle:{width:1.6,color:'rgba(255,255,255,.9)'},itemStyle:{color:'#fff',borderColor:'rgba(15,20,30,.65)',borderWidth:1},label:{show:true,position:'top',distance:8,color:'#fff',fontSize:12,fontWeight:500,formatter:point=>point.value==null?'':Math.round(point.value)+unit},emphasis:{disabled:true}}]};
  const updated=data.updateTime?new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(data.updateTime):'—';
  // 详情沿用卡片同一套天气背景类，昼夜由天气数据自身的 moment 决定。
  const background=weatherBackground(now.cond_code,data.moment);
  // 顶部实况摘要：空气质量描述、风力文案、七日高低温曲线。
  const airNote=(()=>{const n=Number(data.air_now_city?.aqi);if(!Number.isFinite(n))return '';if(n<=50)return '空气质量令人满意，基本无空气污染。';if(n<=100)return '空气质量可接受，但某些污染物可能对极少数异常敏感人群健康有较弱影响。';if(n<=150)return '易感人群症状有轻度加剧，健康人群出现刺激症状。';if(n<=200)return '进一步加剧易感人群症状，可能对健康人群心脏、呼吸系统有影响。';return '心脏病和肺病患者症状显著加剧，运动耐受力降低。';})();
  const windText=[now.wind_dir,now.wind_sc!=null?now.wind_sc+'级':(now.windSpeed!=null?Math.round(now.windSpeed)+' km/h':null)].filter(Boolean).join(' ');
  const highs=days.map(day=>typeof day.tmp_max==='number'?day.tmp_max:null),lows=days.map(day=>typeof day.tmp_min==='number'?day.tmp_min:null),weekValues=[...highs,...lows].filter(value=>value!==null);
  const weekChart={animation:false,grid:{left:0,right:0,top:22,bottom:22},xAxis:{type:'category',boundaryGap:true,data:days.map((day,index)=>dayName(day,index)),axisLine:{show:false},axisTick:{show:false},axisLabel:{show:false}},yAxis:{type:'value',show:false,scale:true,min:weekValues.length?Math.min(...weekValues)-2:0,max:weekValues.length?Math.max(...weekValues)+2:1},series:[{type:'line',data:highs,connectNulls:true,clip:false,symbol:'circle',symbolSize:5,lineStyle:{width:1.6,color:'rgba(255,255,255,.92)'},itemStyle:{color:'#fff'},label:{show:true,position:'top',distance:6,color:'#fff',fontSize:12,fontWeight:500,formatter:point=>point.value==null?'':Math.round(point.value)+'°'}},{type:'line',data:lows,connectNulls:true,clip:false,symbol:'circle',symbolSize:5,lineStyle:{width:1.6,color:'rgba(255,255,255,.6)'},itemStyle:{color:'#fff'},label:{show:true,position:'bottom',distance:6,color:'rgba(255,255,255,.86)',fontSize:12,fontWeight:500,formatter:point=>point.value==null?'':Math.round(point.value)+'°'}}]};
  // 城市标题使用标准链接，在新标签页搜索当前城市并隔离来源窗口。
  return h('article',{class:'wx-detail'+(background?' '+background:''),'aria-label':'天气详情','aria-busy':busy.value},[
   h('header',{class:'wx-header'},[h('div',{class:'wx-heading'},[data.autoLocate&&location.isAuto?h('span',{class:'wx-location-icon',title:'IP 自动定位'},icon(MapPin,20)):null,h('div',[h('div',{class:'wx-title-row'},[h('h2',location.name&&location.coords?[h('a',{class:'wx-city-link',href:'https://www.baidu.com/s?wd='+encodeURIComponent(location.name),onClick:event=>{event.preventDefault();try{GM_openURL('https://www.baidu.com/s?wd='+encodeURIComponent(location.name));}catch(error){report(error);}},title:'百度搜索'+location.name},`${location.name}天气`)]:`${location.name||'选择城市'}天气`),error.value?h('span',{class:'wx-error',role:'alert'},error.value):notice.value?h('span',{class:'wx-notice',role:'status'},notice.value):null]),h('p',`${[location.adm1,location.country].filter(Boolean).join(' · ')} · ${updated} 实况`)])]),h('div',{class:'wx-actions'},[h('div',{class:'wx-city-anchor',ref:cityAnchor},[button('切换城市',Search,toggleCities,{text:'切换城市','aria-expanded':search.value,'aria-controls':'wx-city-popover'}),cityPopover()]),button('刷新天气',Refresh,refreshNow,{disabled:busy.value,class:busy.value?'is-loading':''}),h('button',{type:'button',class:'wx-fullscreen',title:fullscreen.value?'退出全屏':'全屏','aria-label':fullscreen.value?'退出全屏':'全屏',onClick:async()=>{try{await GM_setDetailFullscreen(!fullscreen.value);fullscreen.value=!fullscreen.value;}catch(error){report(error);}}},[h('svg',{width:16,height:16,viewBox:'0 0 16 16',fill:'none',stroke:'currentColor','stroke-width':1.5,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},[h('path',{d:fullscreen.value?'M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4':'M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4'})])]),button('关闭天气',Close,()=>{const data=plainState(shared.value);return (data?GM_closeDetail(data):GM_closeDetail()).catch(report);},{class:'wx-close'})])]),
   h('section',{class:'wx-hero'},[
    h('div',{class:'wx-hero-top'},[
     // 实况与卡片保留同一缓存精度，避免 -0.6° 在详情被取整成 -1°。
     h('strong',{class:'wx-hero-temp'},show(now.tmp,'°')),
     h('div',{class:'wx-hero-meta'},[
      data.air_now_city?.qlty?h('p',{class:'wx-hero-aqi'},[icon(Drops,14),`${data.air_now_city.qlty} / ${data.air_now_city.aqi??'—'}`]):null,
      h('p',{class:'wx-hero-cond'},[image(now.iconSrc,now.cond_txt),h('span',now.cond_txt||'暂无数据'),windText?h('span',windText):null])
     ])
    ]),
    airNote?h('p',{class:'wx-hero-note'},airNote):null,
    h('ul',{class:'wx-hero-stats'},[['温度',`${show(today.tmp_min,'°')}~${show(today.tmp_max,'°')}`],['湿度',show(now.hum,'%')],['气压',show(now.pres,'hPa')],['降水',show(now.pcpn,'mm')],['日出',data.sun?.rise||'—'],['日落',data.sun?.set||'—']].map(([label,value])=>h('li',[h('span',label),h('b',value)])))
   ]),
   h('section',{class:'wx-hourly wx-panel'},[
    h('div',{class:'wx-hourly-head'},[
     h('div',{class:'wx-hourly-title'},[h('h3',[icon(Clock,16),'天气状况'])]),
     h('div',{class:'wx-metric-tabs',role:'tablist','aria-label':'预报指标'},[['temp',Cloud,'气温'],['pop',Droplet,'降水概率'],['windSpeed',Wind,'风速']].map(([value,Component,label])=>h('button',{type:'button',role:'tab',title:label,'aria-label':label,'aria-selected':metric.value===value,class:metric.value===value?'active':'',onClick:()=>metric.value=value},[icon(Component,16)])))
    ]),
    h('div',{class:'wx-hour-body'},[
     button('前几小时',Left,()=>page(-Math.max(4,Math.floor(hourWidth.value/61))),{class:'wx-hour-step',disabled:start===0}),
     h('div',{ref:hourHost,class:'wx-hours-host',onPointerdown:dragStart,onPointerup:dragEnd,onPointercancel:()=>{dragStartX=null;},onWheel:wheelHours},visible.length?[
      h('div',{class:'wx-hours',style:{gridTemplateColumns:`repeat(${visible.length},minmax(0,1fr))`}},visible.map(hour=>h('div',[h('span',hour.fxTime),image(hour.iconSrc,hour.text)]))),
      h(Chart,{class:'wx-chart',style:{height:'64px',width:'100%'},autoresize:true,option:chart,'update-options':{notMerge:true}})
     ]:h('p',{class:'wx-empty'},busy.value?'正在加载逐小时预报…':'暂无逐小时预报')),
     button('后几小时',Right,()=>page(Math.max(4,Math.floor(hourWidth.value/61))),{class:'wx-hour-step',disabled:start>=maxOffset})
    ])
   ]),   h('section',{class:'wx-week wx-panel'},[
    h('div',{class:'wx-section-title'},[h('h3',[icon(Calendar,15),'7日天气预报'])]),
    days.length?h('div',{class:'wx-week-body'},[
     h('div',{class:'wx-week-head',style:{gridTemplateColumns:`repeat(${days.length},minmax(0,1fr))`}},days.map((day,index)=>h('div',{class:['wx-week-col',index===0?'is-today':'']},[h('b',dayName(day,index)),h('span',{class:'wx-week-date'},String(day.date||'').slice(5).replace('-','/')),h('span',{class:'wx-week-cond'},[image(day.iconSrc,day.cond_txt_d),h('span',day.cond_txt_d||'—')])]))),
     h(Chart,{class:'wx-chart wx-week-chart',style:{height:'96px',width:'100%'},autoresize:true,option:weekChart,'update-options':{notMerge:true}}),
     h('div',{class:'wx-week-wind',style:{gridTemplateColumns:`repeat(${days.length},minmax(0,1fr))`}},days.map(day=>h('span',day.wind_sc==null?'—':day.wind_sc+'级')))
    ]):h('p',{class:'wx-empty'},'暂无多日预报')
   ]),
  ]);
 };
}};


// 一次读取包内素材；动态拼接路径避免导入器的静态 URL 内联改写 GM_readFile 参数。
const assetNames=["clear-day.svg", "clear-night.svg", "cloud.webp", "drizzle.svg", "fog.svg", "hail.svg", "not-available.svg", "overcast.svg", "partly-cloudy-day-rain.svg", "partly-cloudy-day.svg", "partly-cloudy-night-rain.svg", "partly-cloudy-night.svg", "rain.svg", "rain_d.webp", "sleet.svg", "snow.svg", "snow_d.webp", "snow_n.webp", "thunderstorms-rain.svg", "thunder_d.webp", "thunder_n.webp"];
await Promise.all(assetNames.map(async name=>{const path=['assets',name].join('/');assetMap.set(path,await GM_readFile(path,{mode:'dataurl'}));}));
let css=await GM_readFile(['assets','weather.css'].join('/'),{mode:'text'});
for(const [path,url]of assetMap)css=css.split(path).join(url);
GM_addStyle(css+`
html,body,#root{margin:0;width:100%;height:100%;min-width:0;min-height:0}html,body{background:#101623}body{font-family:Arial,'Microsoft YaHei',sans-serif}#root{overflow:hidden;color:#fff}*{box-sizing:border-box}button{font:inherit}button:focus-visible{outline:2px solid #8fcaff;outline-offset:-3px}
.xtab-xtab-weather{width:100%;height:100%;min-height:0;container-type:size;overflow:hidden}.weather-icon{position:relative;display:flex;flex-direction:column;justify-content:space-between;width:100%;height:100%;padding:14px;background-color:#154280;background-size:cover;background-position:center;color:white;cursor:pointer;isolation:isolate}.weather-icon:before{z-index:-1;pointer-events:none}.weather-icon p{margin:0}.wx-card-main{display:flex;justify-content:space-between;gap:12px;width:100%}.wx-card-city{display:flex;align-items:center;gap:4px;font-size:13px}.wx-card-city span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.wx-card-temp{font-size:34px;font-weight:700;line-height:1.2}.wx-card-condition{text-align:right;font-size:13px;line-height:1.5;flex-shrink:0}.wx-card-condition>p:first-child{display:flex;align-items:center;justify-content:flex-end;gap:4px}.wx-card-condition img{width:28px;height:28px}.weather-icon ul{margin:0;padding:0;list-style:none}.weather-icon li img{display:block;margin:auto}.wx-card-notice{font-size:11px;line-height:1.4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.wx-card-notice.error{color:#ffccc4}.wx-card-skeleton{font-size:12px;margin-top:8px;opacity:.8}.wx-detail{min-height:100%;overflow:hidden}.wx-detail>.wx-header{flex-wrap:wrap}.wx-heading{max-width:100%}.wx-title-row h2{overflow-wrap:anywhere}.wx-city-search{position:fixed;right:auto;width:300px;max-width:calc(100vw - 16px);max-height:calc(100dvh - 16px);overflow:auto;overscroll-behavior:contain}.wx-city-anchor{position:static}.wx-actions{position:relative}.wx-city-search{right:auto}.wx-detail .wx-close{display:inline-flex}.wx-chart svg{display:block;overflow:visible}
/* 五种模板采用原版结构；超小容器限制字号，避免撑大卡片。 */
.weather-icon.icon-1x1{align-items:center;justify-content:center;text-align:center;padding:0}.icon-1x1 .wx-card-main{justify-content:center}.icon-1x1 .wx-card-city{justify-content:center;font-size:12px}.icon-1x1 .wx-card-temp{font-size:16px}
.weather-icon.icon-1x2{flex-direction:row;align-items:center;justify-content:space-between;padding:0 6px}.icon-1x2 .wx-card-main{align-items:center}.icon-1x2 .wx-card-city,.icon-1x2 .wx-card-condition{font-size:12px}.icon-1x2 .wx-card-temp{font-size:22px;font-weight:400;line-height:22px}.icon-1x2 .wx-card-condition{white-space:nowrap}.icon-1x2 .wx-card-condition img{width:16px;height:16px}
.weather-icon.icon-2x1{justify-content:space-between;padding:14px 6px;text-align:center}.icon-2x1 .wx-card-main{height:100%;flex-direction:column;align-items:center}.icon-2x1 .wx-card-city{justify-content:center;font-size:12px}.icon-2x1 .wx-card-temp{font-size:22px;font-weight:400}.icon-2x1 .wx-card-condition{text-align:center;width:100%}.icon-2x1 .wx-card-condition>p:first-child{flex-direction:column;justify-content:center;font-size:14px}.icon-2x1 .wx-card-condition img{width:16px;height:16px}
.weather-icon.icon-2x2{padding:14.4px}.icon-2x2 .wx-card-city,.icon-2x2 .wx-card-condition,.icon-2x2 .wx-card-air{font-size:14.4px}.icon-2x2 .wx-card-temp{font-size:31.2px}.icon-2x2 .wx-card-condition{text-align:center}.icon-2x2 .wx-card-condition>p:first-child{flex-direction:column}.icon-2x2 .wx-card-condition img{width:28.8px;height:28.8px}.wx-card-air{line-height:1.4}
.weather-icon.icon-2x4{padding:14.4px}.icon-2x4 .wx-card-temp{font-size:33.6px}.icon-2x4 .wx-card-condition{font-size:12px;line-height:1.1}
@container(max-width:120px){.weather-icon.icon-2x2{padding:8px}.icon-2x2 .wx-card-city,.icon-2x2 .wx-card-condition,.icon-2x2 .wx-card-air{font-size:11px}.icon-2x2 .wx-card-temp{font-size:24px}.icon-2x2 .wx-card-condition img{width:20px;height:20px}}
/* 详情样式内联到脚本：旧插件包缓存里的 weather.css 不会随源码刷新，关键样式必须内联才能送达已安装实例。 */
.wx-detail{padding:16px 20px 14px;background-image:linear-gradient(180deg,rgba(11,18,32,.32) 0%,rgba(11,18,32,.2) 38%,rgba(11,18,32,.62) 74%,rgba(11,18,32,.92) 100%),var(--wx-bg,none)}.wx-header{margin-bottom:8px}.wx-heading h2{line-height:20px}.wx-heading p{line-height:14px}.wx-hero{padding:2px 4px 8px}.wx-hero-temp{font-size:60px}.wx-hero-meta{gap:5px;padding-top:4px}.wx-hero-cond img{width:18px;height:18px}.wx-hero-note{margin-top:8px;line-height:16px}.wx-hero-stats{margin-top:8px}.wx-hourly{margin-top:8px;padding:10px 16px}.wx-hourly .wx-hours{margin:6px 0 0}.wx-hourly .wx-hours>div{gap:4px}.wx-hourly .wx-hours img{width:20px;height:20px}.wx-week{margin-top:8px;padding:10px 16px}.wx-week .wx-section-title{margin-bottom:4px}.wx-week-col{gap:2px;padding:5px 4px}.wx-week-cond img{width:16px;height:16px}.wx-week-wind{color:#e4eaf4}@media(max-width:760px){.wx-detail{padding:14px 12px 10px}.wx-hero-temp{font-size:48px}}

/* 兼容已缓存的旧版样式：关闭按钮的图标与悬停、焦点区域保持居中。 */
.wx-actions .wx-close{width:34px;height:34px;flex-shrink:0;padding:0}
`);
if(appDisposed)return;
try{await readPreferences();}catch(error){report(error);}
if(appDisposed)return;
if(openedSnapshot)applyWeatherSnapshot(openedSnapshot);
// 按宿主提供的实际行列跨度选择旧版五种卡片模板。
const layout=ref(GM_info.size||'2x4');
const stopLayout=GM_onLayoutChange(next=>{layout.value=next.size;});
GM_onDispose(stopLayout);
function cardTemplate(size){const match=/^(\d+)x(\d+)$/.exec(size||'');if(!match)return '2x2';const rows=Number(match[1]),columns=Number(match[2]);return rows===1?(columns===1?'1x1':'1x2'):columns===1?'2x1':columns>=4?'2x4':'2x2';}
const WeatherCard={setup(){return ()=>{const data=state.value,now=data.now||{},days=data.daily_forecast||[],today=days[0]||{},condition=now.cond_txt||'天气暂不可用',size=cardTemplate(layout.value);
 const open=()=>{const data=plainState(state.value);return (data?GM_openDetail({width:920,height:600,header:false,radius:22},data):GM_openDetail({width:920,height:600,header:false,radius:22})).catch(report);};
 return h('div',{class:'xtab-xtab-weather'},[h('article',{class:['weather-icon','icon-'+size,weatherBackground(now.cond_code,data.moment)],tabindex:0,role:'button','aria-label':(data.location?.name||'')+'天气，查看详情',onClick:open,onKeydown:event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();open();}}},[
  h('div',{class:'wx-card-main'},[h('div',{class:'wx-card-head'},[h('p',{class:'wx-card-city'},[h('span',data.location?.name||'选择城市'),size!=='2x1'?icon(MapPin,12):null]),h('p',{class:'wx-card-temp'},show(now.tmp,'°'))]),size!=='1x1'?h('div',{class:'wx-card-condition'},[h('p',[h('span',condition),image(now.iconSrc,condition)]),size==='1x2'?h('p',`${show(today.tmp_min,'°')} ~ ${show(today.tmp_max,'°')}`):size==='2x4'?h('p',`最低 ${show(today.tmp_min,'°')} 最高 ${show(today.tmp_max,'°')}`):null]):null]),
  size==='2x2'?h('div',{class:'wx-card-air'},[h('p',`AQI ${data.air_now_city?.qlty||'暂无'}/${data.air_now_city?.aqi??'—'}`),h('p',`最高${show(today.tmp_max,'°')} 最低${show(today.tmp_min,'°')}`)]):null,
  size==='2x4'?(days.length?h('ul',days.slice(1,7).map((day,index)=>h('li',[h('p',dayName(day,index+1)),h('p',[image(day.iconSrc,day.cond_txt_d)]),h('p',`${show(temp(day.tmp_min),'°')} / ${show(temp(day.tmp_max),'°')}`)]))):h('p',{class:'wx-card-skeleton'},data.locationError?'点击打开详情，可重试或更换城市':'正在加载天气预报…')):null,
  data.locationError?h('p',{class:'wx-card-notice error',role:'alert'},data.locationError):null
 ])]);};}};
const view=ref(GM_info.view||'card');root.dataset.view=view.value;
const stopView=GM_onViewChange(next=>{view.value=next;root.dataset.view=next;});
GM_onDispose(stopView);
// 详情关闭后接收回传快照更新卡片，并按同一城市重建卡片轮询，避免旧任务写回旧状态。
function applyDetailClose(data){
 const next=snapshotState(data);
 if(!applyWeatherSnapshot(next))return;
 if(!preferencesReady)return;
 pollTask?.stop();pollTask=null;pollKey='';
 void refreshWeather(state,{reuse:true}).catch(()=>{});
}
if(GM_info.view!=='detail'&&typeof GM_onDetailClose==='function')stopDetailClose=GM_onDetailClose(applyDetailClose);
app=Vue.createApp({setup(){return ()=>h(view.value==='card'?WeatherCard:WeatherDetail);}});app.mount(root);
GM_onDispose(GM_cloudStorage.onChange(event=>{if(event.key==null||event.key==='preferences')void changedPreferences();}));
if(preferencesReady)void refreshWeather(state).catch(report);

})().catch(error=>{root.textContent="天气插件加载失败："+(error?.message||String(error));});
