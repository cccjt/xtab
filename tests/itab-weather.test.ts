import {expect,it,vi} from 'vitest';
import fs from 'node:fs';
import vm from 'node:vm';

// 与现有交付模块测试保持一致：执行真实 JS，注入宿主通道而不访问网络。
const scope=vm.createContext({URLSearchParams,Intl});
for(const name of ['itab-weather-condition','itab-weather-model','itab-weather-api'])vm.runInContext(fs.readFileSync('native/'+name+'.js','utf8').replace(/^import .*;\r?\n/gm,'').replaceAll('export ',''),scope);
const {cityShape,weatherShape,weatherCoordinates,getWeatherApi,getWeather24HApi,getCityLookup}=scope;

it('城市保留经纬度且拒绝无效坐标，不把城市编号当经纬度',()=>{
 const city=cityShape({id:1,name:'成都',admin1:'四川',latitude:30.67,longitude:104.07});
 expect(city).toMatchObject({id:'1',name:'成都',adm1:'四川',coords:'104.07,30.67'});
 expect(weatherCoordinates(city.coords)).toEqual({latitude:30.67,longitude:104.07});
 for(const value of ['1815286','180,91','NaN,0',',','https://example.com'])expect(weatherCoordinates(value)).toBeNull();
});
it('自有天气数据适配原版卡片、七日及逐小时详情，保留零值和缺失状态',()=>{
 const result=weatherShape({timezone:'Asia/Shanghai',updatedAt:'2026-12-05T00:00:00Z',current:{temperature:0,weatherCode:0,isDay:true,humidity:0},forecast:[{date:'2026-12-05',weatherCode:3,low:0,high:10,sunrise:'2026-12-05T00:00:00Z'}],hourly:[{time:'2026-12-05T01:00:00Z',temperature:0,weatherCode:61,precipitationProbability:0}]});
 expect(result.now).toMatchObject({tmp:0,hum:0,cond_txt:'晴'});
 expect(result.daily_forecast[0]).toMatchObject({tmp_min:0,tmp_max:10});
 expect(result.hourly[0]).toMatchObject({fxTime:'09:00',temp:0,pop:0,text:'小雨'});
 expect(result.air_now_city).toEqual({qlty:'暂无',aqi:'—'});
 expect(result.sun.rise).toBe('08:00');
 expect(result.now.pres).toBe('—');
});
it('空响应不能转换为晴天、零温度或伪造预报',()=>{
 expect(()=>weatherShape({})).toThrow();
 expect(()=>weatherShape({current:{temperature:null,weatherCode:0}})).toThrow();
});
it('卡片及逐小时预报复用自有请求，拒绝无坐标的旧城市编号',async()=>{
 const service=vi.fn().mockResolvedValue({current:{temperature:15,weatherCode:0},hourly:[]});
 scope.window={__XTAB_SERVICE:service};
 expect((await getWeatherApi({location:'1815286'})).data).toBeNull();
 expect(service).not.toHaveBeenCalled();
 const results=await Promise.all([getWeatherApi({coords:'104.1,30.6'}),getWeather24HApi({coords:'104.1,30.6'})]);
 expect(service).toHaveBeenCalledTimes(1);
 expect(service).toHaveBeenCalledWith('native',{path:'/api/weather?longitude=104.1&latitude=30.6'});
 expect(results[0].data.now.tmp).toBe(15);
});
it('城市搜索通过自有通道且接口失败返回可渲染的空状态',async()=>{
 const service=vi.fn().mockRejectedValue(Error('服务暂不可用'));
 scope.window={__XTAB_SERVICE:service};
 expect(await getCityLookup({location:'成都'})).toEqual({data:[]});
 expect(service).toHaveBeenCalledWith('native',{path:'/api/weather/cities?q=%E6%88%90%E9%83%BD'});
 expect(await getWeatherApi({coords:'0,0'})).toEqual({data:null});
 expect(await getWeather24HApi({coords:'0,0'})).toEqual({data:{hourly:[]}});
});
