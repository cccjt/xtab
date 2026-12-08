import {getWeatherApi,getIpCity} from './weatherApi-Cad9TOol.js?v=mxd517yx';
import {recentWeatherCities} from './itab-weather-model.js?v=mxd517yx';
import {l as storage} from './globStorageState-Ci2MglOw.js?v=mxd517yx';

/** 本地天气有效期：与后端两小时缓存对齐，有效期内不重复请求。 */
export const WEATHER_TTL=7200000;
let revision=0;
/** 本地成功取数是否仍在两小时内；缺少时间或时间超前按有效处理，避免异常时钟反复请求。 */
export function weatherIsFresh(value,now=Date.now()){
 const at=value?.fetchedAt;
 return typeof at==='number'&&Number.isFinite(at)&&now-at<WEATHER_TTL;
}
/** 距下一次自动刷新还有多久；没有本地成功时间时立即刷新。 */
export function weatherRefreshDelay(value,now=Date.now()){
 const at=value?.fetchedAt;
 if(typeof at!=='number'||!Number.isFinite(at))return 0;
 return Math.max(0,Math.min(WEATHER_TTL,WEATHER_TTL-(now-at)));
}
// 卡片与详情共用请求序号，旧定位响应不能覆盖后来选择的手动城市。
export async function refreshWeather(shared,{manual,automatic,force=false}={}){
 const previous=shared.value||{};
 const manualLocation=manual||previous.manualLocation||previous.location;
 const autoLocate=manual?false:typeof automatic==='boolean'?automatic:previous.autoLocate===true;
 // 两小时内已成功取过同一城市的数据直接复用；显式选城、切换城市、自动定位与强制刷新继续走取数。
 const target=autoLocate?null:manualLocation;
 if(!force&&!manual&&previous.location?.coords&&weatherIsFresh(previous)&&(!target?.coords||target.coords===previous.location.coords))return previous;
 const id=++revision;
 const save=value=>{shared.value=value;storage.set('weather',value);};
 save({...previous,manualLocation,autoLocate,locationError:''});
 try{
  const resolved=autoLocate?await getIpCity():manualLocation;
  const location=resolved?{...resolved,isAuto:autoLocate}:null;
  if(id!==revision)return;
  if(!location?.coords)throw Error(autoLocate?'自动定位暂不可用，请选择城市或稍后重试':'请选择城市');
  // 城市改变后立即清除不属于新城市的预报，避免把旧天气标成新城市。
  if(location.coords!==previous.location?.coords){const cached=(previous.recentCities||[]).find(row=>row.location.coords===location.coords);save({...shared.value,now:{tmp:'—',cond_txt:'正在加载'},daily_forecast:[],hourly:[],...cached,location});}
  const result=await getWeatherApi({coords:location.coords,force});
  if(id!==revision)return;
  if(!result.data)throw Error('天气加载失败，请稍后重试');
  // 命中本地缓存时沿用原取数时间，避免重复刷新把两小时有效期不断顺延。
  const current={...result.data,location,fetchedAt:result.fetchedAt??Date.now()};
  // 刷新已有天气只更新仍存在的记录；显式选择城市才重新加入已删除的历史。
  const history=shared.value.recentCities;
  const recentCities=manual||!Array.isArray(history)||(autoLocate&&location.coords!==previous.location?.coords)
   ?recentWeatherCities(history,current)
   :history.map(row=>row.location.coords===location.coords?recentWeatherCities([],current)[0]:row);
  save({...current,manualLocation,autoLocate,recentCities,locationError:''});
 }catch(error){if(id!==revision)return;save({...shared.value,locationError:error.message});throw error;}
}
