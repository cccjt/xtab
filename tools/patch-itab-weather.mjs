import fs from 'node:fs/promises';
import path from 'node:path';

/** 保留原版天气视图，仅适配自有 API、缺失状态及预览不请求网络的约束。 */
export async function patchItabWeather(target='public/itab'){
 for(const name of ['itab-weather.js','itab-weather-model.js','itab-weather-condition.js'])await fs.copyFile('native/'+name,path.join(target,'chunks',name));
 await fs.copyFile('native/itab-weather-api.js',path.join(target,'chunks/weatherApi-Cad9TOol.js'));
 const patch=async(name,transform)=>{const file=path.join(target,'chunks',name);await fs.writeFile(file,transform(await fs.readFile(file,'utf8')));};
 await patch('preview-tKMRTAj7.js',source=>source.replace('now:{tmp:"—",cond_txt:"天气服务未接入"},daily_forecast:[{}],air_now_city:{}','now:{tmp:"—",cond_txt:"天气暂不可用",iconSrc:"/builtin/weather-icons/not-available.svg",hum:"—",pres:"—",pcpn:"—",wind_dir:"—",wind_sc:"—"},daily_forecast:[],air_now_city:{qlty:"暂无",aqi:"—"}').replace('sun:{},rain:{}','sun:{rise:"—",set:"—"},rain:null'));
 await patch('icon-1sUqpUZr.js',source=>source.replace('props:{size:String}','props:{size:String,preview:Boolean}').replace('const Q=g();w(','const Q=g();!h.preview&&w(').replace('||{}}),W=', '||{tmp_min:"—",tmp_max:"—"}}),W='));
 await patch('Content-CntAXenj.js',source=>source.replace('d(_)&&d(_).now?','d(_)?.location?.id&&d(_).now?').replace('||{}}),W=', '||{tmp_min:"—",tmp_max:"—"}}),W=').replace('f(d(j)(d(b).updateTime))','f(d(b).updateTime?d(j)(d(b).updateTime):"—")'));
}
