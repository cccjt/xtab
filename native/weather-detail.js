import {_ as vnode,s as ref,n as mounted,v as unmounted} from './vendor-vue-QiEyXJYV.js';
import {u as useWeather,I as MapPin,w as weatherBackground} from './preview-tKMRTAj7.js';
import {l as storage} from './globStorageState-Ci2MglOw.js';
import {dialogApp} from './global-DJKr6lOz.js';
import {getCityLookup} from './weatherApi-Cad9TOol.js';
import {refreshWeather,weatherIsFresh} from './weather-controller.js';
import {compactTemperature as temp,temperatureRange,recentWeatherCities} from './xtab-weather-model.js';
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
if(!document.querySelector('link[data-weather-detail]')){const link=document.createElement('link');link.rel='stylesheet';link.href='/xtab/assets/xtab-weather.css';link.dataset.weatherDetail='';document.head.append(link);}
const icon=(component,size=16)=>h(component,{size,'stroke-width':1.5,'aria-hidden':true});
const image=(src,label,className='')=>h('img',{src:src||'/builtin/weather-icons/not-available.svg',alt:label||'',class:className});
const show=(value,unit='')=>value==null||value==='—'?'—':`${value}${unit}`;
const dayName=(day,index)=>index===0?'今天':index===1?'明天':index===2?'后天':'周'+['日','一','二','三','四','五','六'][new Date(day.date+'T12:00:00').getDay()];
/** 从预报中筛出今天起最多七天；兼容旧缓存中带历史日期的 31 天预报。 */
function upcomingDays(days,todayKey){
 const list=Array.isArray(days)?days:[];
 const future=list.filter(day=>typeof day?.date==='string'&&day.date>=todayKey);
 return (future.length?future:list).slice(0,7);
}

export default {setup(){
 const shared=useWeather(),weather=ref(shared.value),recent=ref(shared.value.recentCities||recentWeatherCities([],shared.value)),busy=ref(false),error=ref(''),notice=ref(''),cities=ref([]),search=ref(false),query=ref(''),searching=ref(false),metric=ref('temp'),offset=ref(0),hourWidth=ref(980),hourHost=ref(),cityAnchor=ref(),cityInput=ref();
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
  searching.value=true;timer=setTimeout(async()=>{const result=await getCityLookup({location:value.trim()});if(!disposed&&id===searchRequest){cities.value=result.data;searching.value=false;}},250);
 }
 function select(city){search.value=false;query.value='';cities.value=[];searchRequest++;load(city);}
 // 删除历史不切换当前城市；持久化空数组，避免下次打开重新生成记录。
 function removeRecent(city){recent.value=recent.value.filter(row=>row.location.coords!==city.coords);shared.value={...shared.value,recentCities:recent.value};weather.value=shared.value;storage.set('weather',shared.value);}
 // 城市浮窗锚定切换按钮；关闭浮窗不影响天气详情及输入焦点之外的桌面。
 function toggleCities(){search.value=!search.value;query.value='';cities.value=[];searchRequest++;clearTimeout(timer);searching.value=false;}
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
  if(!host||hourAnim)return;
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
 mounted(()=>{load();observer=new ResizeObserver(entries=>{hourWidth.value=entries[0].contentRect.width;});if(hourHost.value)observer.observe(hourHost.value);document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape,true);});
 unmounted(()=>{disposed=true;request++;searchRequest++;clearTimeout(timer);clearTimeout(noticeTimer);observer?.disconnect();document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape,true);});
 function button(label,component,action,extra={}){return h('button',{type:'button',title:label,'aria-label':label,onClick:action,...extra},[icon(component),extra.text||null]);}
 function metricBox(label,value,unit,component){return h('div',{class:'wx-metric'},[h('div',[icon(component,14),label]),h('p',[h('strong',show(value)),h('span',value==='—'||value==null?'':unit)])]);}
 function cityPopover(){return search.value?h('section',{class:'wx-city-search',id:'wx-city-popover',role:'dialog','aria-label':'切换城市'},[
  h('div',{class:'wx-city-title'},[h('label',{for:'wx-city-input'},'切换城市'),
  h('div',{class:'wx-auto-location'},[h('span','自动定位'),h('button',{type:'button',role:'switch','aria-label':'自动定位','aria-checked':shared.value.autoLocate===true,disabled:busy.value,onClick:()=>{const on=!shared.value.autoLocate;load(undefined,on,on);}},h('i'))])]),
  h('div',{class:'wx-city-input'},[icon(Search,15),h('input',{ref:cityInput,id:'wx-city-input',type:'search',name:'weather-city-query',autocomplete:'off',autocorrect:'off',autocapitalize:'off',spellcheck:false,placeholder:'输入城市、乡镇',value:query.value,onInput:e=>lookup(e.target.value)})]),
  query.value.trim()?h('div',{class:'wx-city-results','aria-live':'polite'},searching.value?'正在搜索…':cities.value.length?cities.value.map(city=>h('button',{type:'button',onClick:()=>select(city)},[icon(MapPin,15),h('span',city.label)])):query.value.trim().length>=2?'未找到城市，请换个名称重试':'请输入至少两个字'):
  h('div',{class:'wx-recent'},[h('p','最近使用'),...recent.value.map(row=>{const selected=row.location.coords===weather.value.location?.coords,day=row.daily_forecast[0]||{};return h('div',{class:'wx-recent-row'},[h('button',{type:'button',class:'wx-recent-city'+(selected?' selected':''),'aria-label':'切换到'+row.location.name,onClick:()=>select(row.location)},[
   h('div',{class:'wx-recent-top'},[h('strong',`${selected?'当前城市 · ':''}${row.location.name}`),h('b',show(temp(row.now.tmp),'°'))]),
   h('div',{class:'wx-recent-bottom'},[h('span',[image(row.now.iconSrc,row.now.cond_txt),row.now.cond_txt]),h('span',`最高 ${show(temp(day.tmp_max),'°')} / 最低 ${show(temp(day.tmp_min),'°')}`)])
  ]),button('删除'+row.location.name+'的历史记录',Close,()=>removeRecent(row.location),{class:'wx-recent-remove'})]);})])
 ]):null;}
 return ()=>{
  const data=weather.value||{},now=data.now||{},location=data.location||{},nowDate=new Date(),todayKey=`${nowDate.getFullYear()}-${String(nowDate.getMonth()+1).padStart(2,'0')}-${String(nowDate.getDate()).padStart(2,'0')}`,days=upcomingDays(data.daily_forecast,todayKey),today=days[0]||{},hours=data.hourly||[];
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
  // 实况摘要首项显示当天日期与星期，与下方七日预报口径一致。
  const todayLabel=today.date?`${String(today.date).slice(5).replace('-','/')} ${'周'+['日','一','二','三','四','五','六'][new Date(today.date+'T12:00:00').getDay()]}`:'';
  const highs=days.map(day=>typeof day.tmp_max==='number'?day.tmp_max:null),lows=days.map(day=>typeof day.tmp_min==='number'?day.tmp_min:null),weekValues=[...highs,...lows].filter(value=>value!==null);
  const weekChart={animation:false,grid:{left:0,right:0,top:22,bottom:22},xAxis:{type:'category',boundaryGap:true,data:days.map((day,index)=>dayName(day,index)),axisLine:{show:false},axisTick:{show:false},axisLabel:{show:false}},yAxis:{type:'value',show:false,scale:true,min:weekValues.length?Math.min(...weekValues)-2:0,max:weekValues.length?Math.max(...weekValues)+2:1},series:[{type:'line',data:highs,connectNulls:true,clip:false,symbol:'circle',symbolSize:5,lineStyle:{width:1.6,color:'rgba(255,255,255,.92)'},itemStyle:{color:'#fff'},label:{show:true,position:'top',distance:6,color:'#fff',fontSize:12,fontWeight:500,formatter:point=>point.value==null?'':Math.round(point.value)+'°'}},{type:'line',data:lows,connectNulls:true,clip:false,symbol:'circle',symbolSize:5,lineStyle:{width:1.6,color:'rgba(255,255,255,.6)'},itemStyle:{color:'#fff'},label:{show:true,position:'bottom',distance:6,color:'rgba(255,255,255,.86)',fontSize:12,fontWeight:500,formatter:point=>point.value==null?'':Math.round(point.value)+'°'}}]};
  // 城市标题使用标准链接，在新标签页搜索当前城市并隔离来源窗口。
  return h('article',{class:'wx-detail'+(background?' '+background:''),'aria-label':'天气详情','aria-busy':busy.value,onContextmenu:event=>event.preventDefault()},[
   h('header',{class:'wx-header'},[h('div',{class:'wx-heading'},[data.autoLocate&&location.isAuto?h('span',{class:'wx-location-icon',title:'IP 自动定位'},icon(MapPin,20)):null,h('div',[h('div',{class:'wx-title-row'},[h('h2',location.name&&location.coords?[h('a',{class:'wx-city-link',href:'https://www.baidu.com/s?wd='+encodeURIComponent(location.name),target:'_blank',rel:'noopener noreferrer',title:'百度搜索'+location.name},`${location.name}天气`)]:`${location.name||'选择城市'}天气`),error.value?h('span',{class:'wx-error',role:'alert'},error.value):notice.value?h('span',{class:'wx-notice',role:'status'},notice.value):null]),h('p',`${[location.adm1,location.country].filter(Boolean).join(' · ')} · ${updated} 实况`)])]),h('div',{class:'wx-actions'},[h('div',{class:'wx-city-anchor',ref:cityAnchor},[button('切换城市',Search,toggleCities,{text:'切换城市','aria-expanded':search.value,'aria-controls':'wx-city-popover'}),cityPopover()]),button('刷新天气',Refresh,refreshNow,{disabled:busy.value,class:busy.value?'is-loading':''}),button('关闭天气',Close,()=>dialogApp.visible=false,{class:'wx-close'})])]),
   h('section',{class:'wx-hero'},[
    h('div',{class:'wx-hero-top'},[
     h('strong',{class:'wx-hero-temp'},show(temp(now.tmp),'°')),
     h('div',{class:'wx-hero-meta'},[
      data.air_now_city?.qlty?h('p',{class:'wx-hero-aqi'},[icon(Drops,14),`${data.air_now_city.qlty} / ${data.air_now_city.aqi??'—'}`]):null,
      h('p',{class:'wx-hero-cond'},[image(now.iconSrc,now.cond_txt),h('span',now.cond_txt||'暂无数据'),windText?h('span',windText):null])
     ])
    ]),
    airNote?h('p',{class:'wx-hero-note'},airNote):null,
    h('ul',{class:'wx-hero-stats'},[todayLabel?['日期',todayLabel]:null,['温度',`${show(temp(today.tmp_min),'°')}~${show(temp(today.tmp_max),'°')}`],['湿度',show(now.hum,'%')],['气压',show(now.pres,'hPa')],['降水',show(now.pcpn,'mm')],['日出',data.sun?.rise||'—'],['日落',data.sun?.set||'—']].filter(Boolean).map(([label,value])=>h('li',[h('span',label),h('b',value)])))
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
      h(Chart,{class:'wx-chart',style:{height:'92px',width:'100%'},autoresize:true,option:chart,'update-options':{notMerge:true}})
     ]:h('p',{class:'wx-empty'},busy.value?'正在加载逐小时预报…':'暂无逐小时预报')),
     button('后几小时',Right,()=>page(Math.max(4,Math.floor(hourWidth.value/61))),{class:'wx-hour-step',disabled:start>=maxOffset})
    ])
   ]),   h('section',{class:'wx-week wx-panel'},[
    h('div',{class:'wx-section-title'},[h('h3',[icon(Calendar,15),'7日天气预报'])]),
    days.length?h('div',{class:'wx-week-body'},[
     h('div',{class:'wx-week-head',style:{gridTemplateColumns:`repeat(${days.length},minmax(0,1fr))`}},days.map((day,index)=>h('div',{class:['wx-week-col',index===0?'is-today':'']},[h('b',dayName(day,index)),h('span',{class:'wx-week-date'},String(day.date||'').slice(5).replace('-','/')),h('span',{class:'wx-week-cond'},[image(day.iconSrc,day.cond_txt_d),h('span',day.cond_txt_d||'—')])]))),
     h(Chart,{class:'wx-chart wx-week-chart',style:{height:'150px',width:'100%'},autoresize:true,option:weekChart,'update-options':{notMerge:true}}),
     h('div',{class:'wx-week-wind',style:{gridTemplateColumns:`repeat(${days.length},minmax(0,1fr))`}},days.map(day=>h('span',day.wind_sc==null?'—':day.wind_sc+'级')))
    ]):h('p',{class:'wx-empty'},'暂无多日预报')
   ]),
  ]);
 };
}};
