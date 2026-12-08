import {_ as h,ae as asyncComponent,s as ref,v as unmounted,n as mounted} from './vendor-vue-QiEyXJYV.js?v=mxd517yx';
import {refreshWeather,weatherRefreshDelay} from './weather-controller.js?v=mxd517yx';
import {_ as preload} from './preload-helper-Bj79fh9f.js?v=mxd517yx';
import {setDialogApp} from './global-DJKr6lOz.js?v=mxd517yx';
import {contentSize} from './icon-size.js?v=mxd517yx';
import {u as useWeather} from './preview-tKMRTAj7.js?v=mxd517yx';
import {l as storage} from './globStorageState-Ci2MglOw.js?v=mxd517yx';
import {cityShape} from './itab-weather-model.js?v=mxd517yx';
import WidgetMoveHandle from './widget-move-handle.js?v=mxd517yx';

const Weather=asyncComponent(()=>preload(()=>import('./icon-1sUqpUZr.js?v=mxd517yx'),['assets/icon-DOYfpMb0.css?v=mxd517yx']));
// 卡片与详情共用局部样式，不依赖先打开详情才能修正预报布局。
if(!document.querySelector('link[data-weather-detail]')){const link=document.createElement('link');link.rel='stylesheet';link.href='/itab/assets/xtab-weather.css?v=mxd517yx';link.dataset.weatherDetail='';document.head.append(link);}
export default {props:{data:Object,preview:Boolean},setup(props){
 const anchor=ref(),hovered=ref(false);
 // 首次回到原版时沿用旧组件保存的城市，不覆盖已经在原版选定的城市或原始数据。
 const weather=useWeather();
 // 页面常开时按本地成功时间每两小时刷新一次；失败后十分钟重试，避免离线时高频请求。
 const RETRY_DELAY=600000;
 let timer,disposed=false;
 function schedule(delay){
  clearTimeout(timer);
  if(disposed)return;
  timer=setTimeout(async()=>{
   // 详情已刷新或刚切换城市时按最新时间顺延，不提前请求。
   if(weatherRefreshDelay(weather.value)>0){schedule(weatherRefreshDelay(weather.value));return;}
   try{await refreshWeather(weather);schedule(weatherRefreshDelay(weather.value));}
   catch{schedule(RETRY_DELAY);}
  },delay);
 }
 mounted(()=>{if(props.preview)return;refreshWeather(weather).then(()=>schedule(weatherRefreshDelay(weather.value)),()=>schedule(RETRY_DELAY));});
 unmounted(()=>{disposed=true;clearTimeout(timer);});
 if(!props.preview&&!weather.value.location?.id){
  let city;try{city=JSON.parse(props.data.config.nativeStorage?.['newtab:v2:weather-city']||'null')?.city;}catch{}
  const location=cityShape(city||{id:1815286,name:'成都',admin1:'四川',country:'中国',latitude:30.66667,longitude:104.06667});
  if(location){weather.value={...weather.value,location};storage.set('weather',weather.value);}
 }
 function open(){if(!props.preview)setDialogApp({...props.data,component:'weather',insetType:'component'});}
 function configure(event){if(event.detail?.id===props.data.id)open();}
 window.addEventListener('xtab:builtin-config',configure);
 unmounted(()=>window.removeEventListener('xtab:builtin-config',configure));
 return ()=>h('section',{ref:anchor,class:'xtab-itab-weather',style:{width:'100%',height:'100%',fontSize:'24px',overflow:'hidden',borderRadius:'inherit'},onMouseenter:()=>hovered.value=true,onMouseleave:()=>hovered.value=false,onClick:event=>{event.stopPropagation();open();}},[
  h(Weather,{size:contentSize(props.data.size||'2x2'),preview:props.preview}),
  !props.preview?h(WidgetMoveHandle,{anchor:()=>anchor.value,hovered:hovered.value}):null
 ]);
}};
