import {cityShape,weatherShape,weatherCoordinates} from './itab-weather-model.js?v=mxd517yx';

/** 本地天气有效期与后端缓存一致：两小时内同一坐标只请求一次。 */
const TTL=7200000;
const cache=new Map();
/** 原版所有天气查询均通过已有宿主通道转接 ycwlsoft-java，不使用旧版在线 API。 */
async function load(params){
 const coords=weatherCoordinates(params.coords);if(!coords)return null;
 const key=`${coords.latitude},${coords.longitude}`,entry=cache.get(key);if(!params.force&&entry&&entry.expires>Date.now())return {data:await entry.promise,fetchedAt:entry.fetchedAt};
 const fetchedAt=Date.now();
 const promise=window.__XTAB_SERVICE('native',{path:'/api/weather?'+new URLSearchParams(coords)}).then(weatherShape).catch(error=>{cache.delete(key);throw error;});
 if(cache.size>=20)cache.delete(cache.keys().next().value);
 cache.set(key,{promise,expires:fetchedAt+TTL,fetchedAt});return {data:await promise,fetchedAt};
}
export async function getWeatherApi(params={}){try{const result=await load(params);return {data:result?.data??null,fetchedAt:result?.fetchedAt??null};}catch{return {data:null,fetchedAt:null};}}
export async function getWeather24HApi(params={}){try{return {data:{hourly:(await load(params))?.data?.hourly||[]}};}catch{return {data:{hourly:[]}};}}
export async function getCityLookup(params={}){
 try{const result=await window.__XTAB_SERVICE('native',{path:'/api/weather/cities?'+new URLSearchParams({q:String(params.location||'')})});return {data:(result.cities||[]).map(cityShape).filter(Boolean)};}catch{return {data:[]};}
}
// 定位只请求自有服务，由服务端解析当前请求 IP，不调用浏览器 GPS。
export async function getIpCity(){
 try{const result=await window.__XTAB_SERVICE('native',{path:'/api/weather/location'});return cityShape(result.city);}catch{return null;}
}
