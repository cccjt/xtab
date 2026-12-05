import {_ as vnode,s as ref,n as mounted,v as unmounted} from './vendor-vue-QiEyXJYV.js';
import {u as useWeather,I as MapPin,w as weatherBackground} from './preview-tKMRTAj7.js';
import {l as storage} from './globStorageState-Ci2MglOw.js';
import {dialogApp} from './global-DJKr6lOz.js';
import {getCityLookup} from './weatherApi-Cad9TOol.js';
import {refreshWeather} from './weather-controller.js';
import {compactTemperature as temp,temperatureRange,recentWeatherCities} from './itab-weather-model.js';
import {I as Refresh} from './IconRefresh-ClBVKnVI.js';
import {I as Search} from './IconSearch-Coz0_PzW.js';
import {I as Close} from './IconX-DJVZ_F96.js';
import {I as Calendar} from './IconCalendar-C86Ov0Aj.js';
import {I as Clock} from './IconClockHour3-gYzg9k1R.js';
import {I as Droplet} from './IconDropletFilled-hjPKTIfL.js';
import {I as Left} from './IconChevronLeft-C0mOdawt.js';
import {I as Right} from './IconChevronRight-ML1sMPDY.js';
import {I as Eye} from './IconEye-0Q538NDI.js';
import {Thermometer,Gauge,Wind,Sunrise,Sunset,Drops,Cloud} from './weather-ui-icons.js';
import {ae as register,aw as Chart,ar as Line,as as Grid,at as Canvas} from './vendor-echarts-C6JVX30v.js';

register([Line,Grid,Canvas]);
// 交付包导出的是 createVNode；对文本和子节点提供 h 的两参数重载。
function h(type,props,children){return typeof props==='string'||typeof props==='number'||Array.isArray(props)?vnode(type,null,props):vnode(type,props,children?.__v_isVNode?[children]:children);}
// 样式单独加载，独立应用页和桌面弹窗使用同一份实现。
if(!document.querySelector('link[data-weather-detail]')){const link=document.createElement('link');link.rel='stylesheet';link.href='/itab/assets/xtab-weather.css?v=0a43e537';link.dataset.weatherDetail='';document.head.append(link);}
const icon=(component,size=16)=>h(component,{size,'stroke-width':1.5,'aria-hidden':true});
const image=(src,label,className='')=>h('img',{src:src||'/builtin/weather-icons/not-available.svg',alt:label||'',class:className});
const show=(value,unit='')=>value==null||value==='—'?'—':`${value}${unit}`;
const dayName=(day,index)=>index===0?'今天':index===1?'明天':index===2?'后天':'周'+['日','一','二','三','四','五','六'][new Date(day.date+'T12:00:00').getDay()];

export default {setup(){
 const shared=useWeather(),weather=ref(shared.value),recent=ref(shared.value.recentCities||recentWeatherCities([],shared.value)),busy=ref(false),error=ref(''),cities=ref([]),search=ref(false),query=ref(''),searching=ref(false),metric=ref('temp'),offset=ref(0),hourWidth=ref(980),hourHost=ref(),cityAnchor=ref(),cityInput=ref();
 let request=0,searchRequest=0,timer,observer,disposed=false,dragStartX=null,wheelDelta=0,wheelAt=0;
 // 结果只提交给仍处于当前城市的请求；切换失败时保留原城市及原数据。
 async function load(location,force=false,automatic){
  const id=++request;busy.value=true;error.value='';
  try{await refreshWeather(shared,{manual:location,force,automatic});if(disposed||id!==request)return;offset.value=0;
  }catch(e){if(!disposed&&id===request)error.value=e.message;}finally{if(!disposed&&id===request){weather.value=shared.value;recent.value=shared.value.recentCities||[];busy.value=false;}}
 }
 // 城市查询去抖，并丢弃旧搜索响应。
 function lookup(value){query.value=value;clearTimeout(timer);const id=++searchRequest;cities.value=[];searching.value=false;
  if(value.trim().length<2)return;
  searching.value=true;timer=setTimeout(async()=>{const result=await getCityLookup({location:value.trim()});if(!disposed&&id===searchRequest){cities.value=result.data;searching.value=false;}},250);
 }
 function select(city){search.value=false;query.value='';cities.value=[];searchRequest++;load(city,true);}
 // 删除历史不切换当前城市；持久化空数组，避免下次打开重新生成记录。
 function removeRecent(city){recent.value=recent.value.filter(row=>row.location.coords!==city.coords);shared.value={...shared.value,recentCities:recent.value};weather.value=shared.value;storage.set('weather',shared.value);}
 // 城市浮窗锚定切换按钮；关闭浮窗不影响天气详情及输入焦点之外的桌面。
 function toggleCities(){search.value=!search.value;query.value='';cities.value=[];searchRequest++;clearTimeout(timer);searching.value=false;}
 function outside(event){if(search.value&&!cityAnchor.value?.contains(event.target))search.value=false;}
 function escape(event){if(search.value&&event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();search.value=false;cityAnchor.value?.querySelector('button')?.focus();}}
 // 轻滑动与箭头同粒度：一次翻一组可见小时，位移不足 28px 视为点击。
 function page(step){const count=Math.max(4,Math.floor(hourWidth.value/61)),maxOffset=Math.max(0,(weather.value?.hourly||[]).length-count);offset.value=Math.max(0,Math.min(maxOffset,offset.value+step));}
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
 mounted(()=>{load();observer=new ResizeObserver(entries=>{hourWidth.value=entries[0].contentRect.width;});if(hourHost.value)observer.observe(hourHost.value);document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape,true);});
 unmounted(()=>{disposed=true;request++;searchRequest++;clearTimeout(timer);observer?.disconnect();document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape,true);});
 function button(label,component,action,extra={}){return h('button',{type:'button',title:label,'aria-label':label,onClick:action,...extra},[icon(component),extra.text||null]);}
 function metricBox(label,value,unit,component){return h('div',{class:'wx-metric'},[h('div',[icon(component,14),label]),h('p',[h('strong',show(value)),h('span',value==='—'||value==null?'':unit)])]);}
 function cityPopover(){return search.value?h('section',{class:'wx-city-search',id:'wx-city-popover',role:'dialog','aria-label':'切换城市'},[
  h('div',{class:'wx-city-title'},[h('label',{for:'wx-city-input'},'切换城市'),
  h('div',{class:'wx-auto-location'},[h('span','自动定位'),h('button',{type:'button',role:'switch','aria-label':'自动定位','aria-checked':shared.value.autoLocate===true,disabled:busy.value,onClick:()=>load(undefined,true,!shared.value.autoLocate)},h('i'))])]),
  h('div',{class:'wx-city-input'},[icon(Search,15),h('input',{ref:cityInput,id:'wx-city-input',type:'search',name:'weather-city-query',autocomplete:'off',autocorrect:'off',autocapitalize:'off',spellcheck:false,placeholder:'输入城市、乡镇',value:query.value,onInput:e=>lookup(e.target.value)})]),
  query.value.trim()?h('div',{class:'wx-city-results','aria-live':'polite'},searching.value?'正在搜索…':cities.value.length?cities.value.map(city=>h('button',{type:'button',onClick:()=>select(city)},[icon(MapPin,15),h('span',city.label)])):query.value.trim().length>=2?'未找到城市，请换个名称重试':'请输入至少两个字'):
  h('div',{class:'wx-recent'},[h('p','最近使用'),...recent.value.map(row=>{const selected=row.location.coords===weather.value.location?.coords,day=row.daily_forecast[0]||{};return h('div',{class:'wx-recent-row'},[h('button',{type:'button',class:'wx-recent-city'+(selected?' selected':''),'aria-label':'切换到'+row.location.name,onClick:()=>select(row.location)},[
   h('div',{class:'wx-recent-top'},[h('strong',`${selected?'当前城市 · ':''}${row.location.name}`),h('b',show(temp(row.now.tmp),'°'))]),
   h('div',{class:'wx-recent-bottom'},[h('span',[image(row.now.iconSrc,row.now.cond_txt),row.now.cond_txt]),h('span',`最高 ${show(temp(day.tmp_max),'°')} / 最低 ${show(temp(day.tmp_min),'°')}`)])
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
  // 城市标题使用标准链接，在新标签页搜索当前城市并隔离来源窗口。
  return h('article',{class:'wx-detail'+(background?' '+background:''),'aria-label':'天气详情','aria-busy':busy.value},[
   h('header',{class:'wx-header'},[h('div',{class:'wx-heading'},[data.autoLocate&&location.isAuto?h('span',{class:'wx-location-icon',title:'IP 自动定位'},icon(MapPin,20)):null,h('div',[h('div',{class:'wx-title-row'},[h('h2',location.name&&location.coords?[h('a',{class:'wx-city-link',href:'https://www.baidu.com/s?wd='+encodeURIComponent(location.name),target:'_blank',rel:'noopener noreferrer',title:'百度搜索'+location.name},`${location.name}天气`)]:`${location.name||'选择城市'}天气`),error.value?h('span',{class:'wx-error',role:'alert'},error.value):null]),h('p',`${[location.adm1,location.country].filter(Boolean).join(' · ')} · ${updated} 实况`)])]),h('div',{class:'wx-actions'},[h('div',{class:'wx-city-anchor',ref:cityAnchor},[button('切换城市',Search,toggleCities,{text:'切换城市','aria-expanded':search.value,'aria-controls':'wx-city-popover'}),cityPopover()]),button('刷新天气',Refresh,()=>load(undefined,true),{disabled:busy.value,class:busy.value?'is-loading':''}),button('关闭天气',Close,()=>dialogApp.visible=false,{class:'wx-close'})])]),
   h('div',{class:'wx-main'},[
    h('section',{class:'wx-current wx-panel'},[h('h3','当前天气'),h('div',{class:'wx-current-summary'},[h('div',[h('div',{class:'wx-temperature'},[h('strong',show(temp(now.tmp),'°')),h('b',now.cond_txt||'暂无数据')]),h('div',{class:'wx-current-caption'},[h('span',`今日 ${show(temp(today.tmp_min),'°')} / ${show(temp(today.tmp_max),'°')}`),data.air_now_city?.aqi!=='—'&&data.air_now_city?.aqi!=null?h('span',{class:'wx-aqi'},`AQI ${data.air_now_city.aqi} · ${data.air_now_city.qlty}`):null])]),image(now.iconSrc,now.cond_txt,'wx-current-image')]),
     h('div',{class:'wx-metrics'},[metricBox('体感',now.feelsLike,'°',Thermometer),metricBox('湿度',now.hum,'%',Droplet),metricBox('预计雨量',now.pcpn,' mm',Drops),metricBox(now.wind_dir||'风速',now.windSpeed,' km/h',Wind),metricBox('气压',now.pres,' hPa',Gauge),metricBox('能见度',now.visibility,' km',Eye)]),
     h('div',{class:'wx-sun'},[h('span',[icon(Sunrise,14),'日出 ',h('b',data.sun?.rise||'—')]),h('span',[icon(Sunset,14),'日落 ',h('b',data.sun?.set||'—')])])]),
    h('section',{class:'wx-daily wx-panel'},[h('div',{class:'wx-section-title'},[h('h3',[icon(Calendar,15),'多日预报']),h('span','最低 / 最高')]),days.length?h('div',days.map((day,index)=>{const range=temperatureRange(day,days);return h('div',{class:'wx-day'},[h('b',dayName(day,index)),image(day.iconSrc,day.cond_txt_d),h('span',{class:'wx-condition',title:day.cond_txt_d},day.cond_txt_d),h('span',{class:'wx-low'},show(temp(day.tmp_min),'°')),h('span',{class:'wx-range'},range?h('i',{style:{left:range.left+'%',width:range.width+'%'}}):null),h('strong',show(temp(day.tmp_max),'°'))]);})):h('p',{class:'wx-empty'},'暂无多日预报')])
   ]),
   h('section',{class:'wx-hourly wx-panel'},[
    h('div',{class:'wx-hourly-head'},[
     h('div',{class:'wx-hourly-title'},[
      button('前几小时',Left,()=>page(-Math.max(4,Math.floor(hourWidth.value/61))),{class:'wx-hour-step',disabled:start===0}),
      button('后几小时',Right,()=>page(Math.max(4,Math.floor(hourWidth.value/61))),{class:'wx-hour-step',disabled:start>=maxOffset}),
      h('h3',[icon(Clock,16),'天气状况'])
     ]),
     h('div',{class:'wx-metric-tabs',role:'tablist','aria-label':'预报指标'},[['temp',Cloud,'气温'],['pop',Droplet,'降水概率'],['windSpeed',Wind,'风速']].map(([value,Component,label])=>h('button',{type:'button',role:'tab',title:label,'aria-label':label,'aria-selected':metric.value===value,class:metric.value===value?'active':'',onClick:()=>metric.value=value},[icon(Component,16)])))
    ]),
    h('div',{ref:hourHost,class:'wx-hours-host',onPointerdown:dragStart,onPointerup:dragEnd,onPointercancel:()=>{dragStartX=null;},onWheel:wheelHours},visible.length?[
     h('div',{class:'wx-hours',style:{gridTemplateColumns:`repeat(${visible.length},minmax(0,1fr))`}},visible.map(hour=>h('div',[h('span',hour.fxTime),image(hour.iconSrc,hour.text)]))),
     h(Chart,{class:'wx-chart',style:{height:'92px',width:'100%'},autoresize:true,option:chart,'update-options':{notMerge:true}})
    ]:h('p',{class:'wx-empty'},busy.value?'正在加载逐小时预报…':'暂无逐小时预报'))])
  ]);
 };
}};
