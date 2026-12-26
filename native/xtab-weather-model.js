import {weatherCondition} from './xtab-weather-condition.js';

/** 只接受明确的经纬度，城市 ID 不能充当坐标或请求地址。 */
export function weatherCoordinates(value){
 if(typeof value!=='string'||!/^[-+]?\d+(?:\.\d+)?,[-+]?\d+(?:\.\d+)?$/.test(value))return null;
 const [longitude,latitude]=value.split(',').map(Number);
 return Number.isFinite(longitude)&&Number.isFinite(latitude)&&Math.abs(longitude)<=180&&Math.abs(latitude)<=90?{longitude,latitude}:null;
}
/** 自有服务的城市字段转换为 xTab 城市选择器格式。 */
export function cityShape(city){
 const coords=`${city.longitude},${city.latitude}`;if(!weatherCoordinates(coords))return null;
 return {id:String(city.id??coords),name:city.name||'所选城市',adm1:city.admin1||'',adm2:'',country:city.country||'',coords,label:[city.name,city.admin1,city.country].filter(Boolean).join(' · ')};
}
const value=n=>typeof n==='number'&&Number.isFinite(n)?Math.round(n*10)/10:'—';
// 原版背景按和风条件组选择，图标与中文描述复用本地已有的官方天气代码表。
function condition(code,isDay=true){const data=weatherCondition(code,isDay);return {...data,code:code===0?'100':[1,2].includes(code)?'101':code===3?'104':[45,48].includes(code)?'500':code>=95?'302':code>=71&&code<=77||[85,86].includes(code)?'400':code>=51&&code<=82?'305':''};}
/** 服务端风速单位为 km/h，按蒲福风级阈值换算，不把风速误作风级。 */
function wind(speed){if(typeof speed!=='number'||!Number.isFinite(speed)||speed<0)return '—';return [1,6,12,20,29,39,50,62,75,89,103,118,Infinity].findIndex(limit=>speed<limit);}
function direction(degrees){return typeof degrees==='number'&&Number.isFinite(degrees)?['北','东北','东','东南','南','西南','西','西北'][Math.round(((degrees%360)+360)%360/45)%8]+'风':'—';}
/** 按天气所在时区取当地日期 YYYY-MM-DD，用于从 31 天预报中筛出从今天开始的七天。 */
function localDate(input,zone){
 const date=new Date(input);
 if(!Number.isFinite(date.getTime()))return '';
 try{
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
  const part=type=>parts.find(item=>item.type===type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
 }catch{return '';}
}
/** 保留真实缺失状态；空气质量、降水和预报没有数据时不合成数值。 */
export function weatherShape(data){
 const current=data?.current;if(!current||!Number.isFinite(current.temperature))throw Error('天气暂不可用');
 const zone=data.timezone||'Asia/Shanghai';
 const time=input=>{if(!input||!Number.isFinite(Date.parse(input)))return '—';try{return new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(input));}catch{return '—';}};
 const info=condition(current.weatherCode,current.isDay),today=localDate(current.time||data.updatedAt||Date.now(),zone);
 // 后端返回过去 15 天 + 今天 + 未来 15 天共 31 天，卡片与七日详情只取今天起的前七天。
 const forecast=(Array.isArray(data.forecast)?data.forecast:[]).filter(day=>typeof day?.date==='string'&&(!today||day.date>=today)).slice(0,7);
 return {status:'ok',moment:current.isDay===false?'n':'d',updateTime:Number.isFinite(Date.parse(data.updatedAt))?Date.parse(data.updatedAt):null,
  now:{tmp:value(current.temperature),feelsLike:value(current.feelsLike),visibility:value(current.visibility),windSpeed:value(current.windSpeed),cond_code:info.code,cond_txt:info.label,iconSrc:info.icon,hum:value(current.humidity),pres:value(current.pressure),pcpn:value(current.precipitationAmount),wind_dir:direction(current.windDirection),wind_sc:wind(current.windSpeed)},
  daily_forecast:forecast.map(day=>{const info=condition(day.weatherCode);return {date:day.date,tmp_min:value(day.low),tmp_max:value(day.high),cond_code_d:info.code,cond_txt_d:info.label,iconSrc:info.icon,wind_sc:wind(day.windSpeed)};}),
  hourly:(Array.isArray(data.hourly)?data.hourly:[]).map(hour=>{const info=condition(hour.weatherCode,hour.isDay);return {fxTime:time(hour.time),temp:typeof hour.temperature==='number'?hour.temperature:null,text:info.label,icon:info.code,iconSrc:info.icon,pop:hour.precipitationProbability??null,pcpn:hour.precipitationAmount??null,windSpeed:typeof hour.windSpeed==='number'?hour.windSpeed:null,wind_sc:wind(hour.windSpeed),wind_dir:direction(hour.windDirection)};}),
  air_now_city:{qlty:'暂无',aqi:'—'},sun:{rise:time(forecast[0]?.sunrise),set:time(forecast[0]?.sunset)},rain:null,lifestyle:[]};
}

/** 卡片温度取整以适配窄列；缺失值不能被 Number 转成零。 */
export function compactTemperature(number){return typeof number==='number'&&Number.isFinite(number)?Math.round(number):'—';}
/** 多日温度条共用一个刻度，只有完整数值才绘制。 */
export function temperatureRange(day,days){
 const numbers=days.flatMap(item=>[item.tmp_min,item.tmp_max]).filter(n=>typeof n==='number'&&Number.isFinite(n));
 if(!numbers.length||![day.tmp_min,day.tmp_max].every(n=>typeof n==='number'&&Number.isFinite(n)))return null;
 const min=Math.min(...numbers),span=Math.max(1,Math.max(...numbers)-min);
 return {left:100*(day.tmp_min-min)/span,width:Math.max(2,100*(day.tmp_max-day.tmp_min)/span)};
}

/** 最近城市只保存显示摘要，按坐标去重，随当前账号的天气配置持久化。 */
export function recentWeatherCities(previous,current){
 const rows=[current,...(Array.isArray(previous)?previous:[])],seen=new Set(),result=[];
 for(const row of rows){
  const location=row?.location;if(!weatherCoordinates(location?.coords)||seen.has(location.coords))continue;
  seen.add(location.coords);
  result.push({location:{...location},now:{tmp:row.now?.tmp??'—',cond_txt:row.now?.cond_txt||'暂无天气',iconSrc:row.now?.iconSrc||'/builtin/weather-icons/not-available.svg'},daily_forecast:(row.daily_forecast||[]).slice(0,1).map(day=>({tmp_min:day.tmp_min??'—',tmp_max:day.tmp_max??'—'}))});
  if(result.length>=6)break;
 }
 return result;
}
