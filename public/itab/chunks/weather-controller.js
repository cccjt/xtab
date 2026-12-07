import {getWeatherApi,getIpCity} from './weatherApi-Cad9TOol.js?v=layoutfix20261207';
import {recentWeatherCities} from './itab-weather-model.js?v=layoutfix20261207';
import {l as storage} from './globStorageState-Ci2MglOw.js?v=layoutfix20261207';

let revision=0;
// 卡片与详情共用请求序号，旧定位响应不能覆盖后来选择的手动城市。
export async function refreshWeather(shared,{manual,automatic,force=false}={}){
 const id=++revision,previous=shared.value||{};
 const manualLocation=manual||previous.manualLocation||previous.location;
 const autoLocate=manual?false:typeof automatic==='boolean'?automatic:previous.autoLocate===true;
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
  const current={...result.data,location};
  // 刷新已有天气只更新仍存在的记录；显式选择城市才重新加入已删除的历史。
  const history=shared.value.recentCities;
  const recentCities=manual||!Array.isArray(history)||(autoLocate&&location.coords!==previous.location?.coords)
   ?recentWeatherCities(history,current)
   :history.map(row=>row.location.coords===location.coords?recentWeatherCities([],current)[0]:row);
  save({...current,manualLocation,autoLocate,recentCities,locationError:''});
 }catch(error){if(id!==revision)return;save({...shared.value,locationError:error.message});throw error;}
}
