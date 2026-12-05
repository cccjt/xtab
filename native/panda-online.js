/**
 * 自有服务展示契约（由宿主白名单桥接，脚本不直接联网）：
 * GM_getService(service,params) => {status:'ok'|'unavailable',message?,updatedAt?,data:{...}}
 * weather {city,temperature,condition,air?,summary?,forecast:[{day,low,high,condition}]}
 * hot {items:[{title,url?,heat?}]}；sports {items:[{home,away,homeScore?,awayScore?,status?,league?}]}
 * monitor {items:[{id?,name,status:'online'|'offline'|'unknown',cpu?,memory?,disk?,updatedAt?}]}
 * stocks {items:[{symbol,name,price,change?}]}；rates {base,items:[{code,rate}]}（1 base 可兑换 rate code）
 * scenery/painting {title,subtitle?,credit?,image?}；image 仅接受自有服务返回的 PNG/JPEG/WebP data URL。
 * 数值必须为有限 number，百分比必须处于 0..100；缺值显示 —，不推断行情、在线状态或更新时间。
 * GM_info.data.serviceData 可提供上述完整响应，界面标记为自定义数据；示例仅限 GM_info.preview。
 */
function onlineWidget(options){
 const info=typeof GM_info==='object'&&GM_info?GM_info:{},initial=info.data||{},service=options.service;
 GM_addStyle(`
 :root{font-family:"Microsoft YaHei",system-ui,sans-serif;color:#36383c;background:#f5f5f5;font-size:12px}
 *{box-sizing:border-box}body{margin:0;overflow:hidden}#root{height:100%;padding:12px;display:flex;flex-direction:column;gap:9px;overflow-y:auto;overflow-x:hidden;container-type:inline-size}#root,.content{scrollbar-width:thin;scrollbar-color:#c9cbd0 transparent}::-webkit-scrollbar{width:3px;height:3px}::-webkit-scrollbar-thumb{background:#c9cbd0;border-radius:4px}[hidden]{display:none!important}
 h3,p{margin:0}h3{font-size:12px;font-weight:500}small{font-size:10px;color:#8a8c90}button,input,select{font:inherit;color:inherit;min-width:0;max-width:100%}
 button{border:0;background:#e9e9eb;border-radius:7px;padding:4px 7px;cursor:pointer}button:hover{background:#dedee1}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #879ca7;outline-offset:1px}
 input,select{border:0;border-radius:6px;background:#eaeaec;padding:4px 6px;height:25px}input{width:100%}.row{display:flex;align-items:center;gap:6px;min-width:0}.between{justify-content:space-between}.fill{flex:1;min-width:0}.truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.toolbar{flex:none}.toolbar h3{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.toolbar .row{flex:none}.edit-toggle{max-width:70px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.form{display:flex;gap:5px;flex:none}.content{flex:1;min-height:0;min-width:0;overflow-y:auto;overflow-x:hidden}.footer{flex:none;font-size:9px;line-height:12px;color:#939498;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.footer:empty{display:none}
 .empty{height:100%;min-height:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:5px;text-align:center}.empty-icon{font-size:27px;line-height:1;color:#a1a8ac}.empty h3{font-size:12px}.empty small{max-width:220px;line-height:1.3}.number{font-size:clamp(24px,16cqw,46px);font-weight:400;font-variant-numeric:tabular-nums;line-height:1.05}.dim{color:#989b9f}.weather-content{display:flex;flex-direction:column;gap:4px}.weather{display:flex;gap:14px;min-height:0;flex:1;align-items:center}.current{flex:1;display:flex;align-items:center;gap:10px;min-width:0}.weather-symbol{font-size:35px;color:#b6a46e}.weather-meta{margin-top:5px}.forecast{display:flex;border-left:1px solid #dddfe1;padding-left:14px;gap:15px}.forecast-day{display:flex;flex-direction:column;gap:10px;text-align:center;font-size:11px}
 .topics{display:grid;grid-template-columns:1fr 1fr;gap:7px 15px}.topic{padding:3px 0;border:0;background:none;display:flex;align-items:center;gap:9px;text-align:left;min-width:0}.rank{width:12px;color:#8c8e92;flex:none}.topic:nth-child(1) .rank{color:#bc8079}.topic:nth-child(2) .rank{color:#b39570}.topic:nth-child(3) .rank{color:#a2a479}.tabs{display:flex;background:#eaeaec;padding:2px;border-radius:8px;gap:2px}.tabs button{flex:1;background:none;padding:4px}.tabs .selected{background:#d9dadd}
 .score{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;text-align:center;gap:10px;height:100%}.team{display:flex;flex-direction:column;align-items:center;gap:8px;min-width:0}.crest{display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:#e7e2eb;color:#a28bad;font-weight:600}.team:last-child .crest{background:#e0e8ee;color:#7f9db1}.score-number{font-size:clamp(19px,9cqw,34px);white-space:nowrap;font-variant-numeric:tabular-nums}.score-caption{display:block;margin-top:10px}.quote{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 0;border-bottom:1px solid #e4e4e6}.quote:last-child{border:0}.quote strong{font-size:15px;font-weight:500}.quote small{display:block;margin-top:2px}.right{text-align:right}.up{color:#ad6571}.down{color:#729b88}.rates{display:grid;grid-template-columns:1fr 1fr;gap:0 17px}.rate{border:0}.rate strong{font-size:15px}.monitor-list{display:flex;flex-direction:column;gap:12px}.metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:8px}.metric small{display:flex;justify-content:space-between;gap:3px}.track{height:4px;background:#e4e6e7;border-radius:3px;margin-top:5px;overflow:hidden}.bar{height:100%;background:#91aba4}.offline{color:#a58d7a}.online{color:#77978b}
 .art{height:100%;min-height:80px;position:relative;border-radius:12px;overflow:hidden;display:flex;align-items:flex-end;background:linear-gradient(155deg,#e4e7e5,#c5d1d5)}.art img{position:absolute;width:100%;height:100%;object-fit:cover}.art-caption{position:relative;padding:15px;z-index:1;background:linear-gradient(transparent,#0008);color:white;width:100%;padding-top:35px}.art-caption small{color:#ffffffc0}.art-caption strong{display:block;font-size:19px;margin-bottom:5px}.painting{padding:9px;background:#9f8562;border:3px solid #ab9373;border-radius:8px}.painting .art{border-radius:0;background:#f5f1e5}.painting .art-caption{background:#f5f1e5e8;color:#635d50;padding:10px;text-align:center}.painting .art-caption strong{font-size:13px}.painting .art-caption small{color:#99917e}.sample{font-size:9px;background:#e9e4d9;color:#91826a;border-radius:4px;padding:2px 4px;white-space:nowrap}
 @container(max-width:220px){.forecast{display:none}.topics,.rates{grid-template-columns:1fr}.weather-symbol{font-size:26px}.score{gap:5px}.metrics{gap:5px}.quote{padding:5px 0}}
 @media(max-height:180px){#root{padding:8px;gap:5px}.toolbar button{padding:3px 6px}.toolbar select{height:22px;padding:2px 5px}.tabs{padding:1px}.tabs button{padding:3px}.empty{gap:4px}.empty-icon{font-size:24px}.empty small{font-size:9px}.footer{line-height:10px}.topics{gap:2px 12px}.topic{padding:0;font-size:11px;line-height:14px}.forecast-day{gap:5px}.weather-content>small{font-size:9px}.edit-toggle{max-width:55px}}
 @media(max-width:100px){#root{padding:5px;gap:3px}.toolbar h3{font-size:10px}.toolbar button,.toolbar select,.form,.tabs,.footer,.empty small,.sample,.weather-symbol,.forecast,.score .crest,.score-caption,.metrics,.quote small{display:none}.empty{min-height:24px;gap:2px}.empty-icon{font-size:16px}.empty h3{font-size:9px}.current{gap:0}.number{font-size:24px}.weather-meta{font-size:9px}.topic{gap:3px;font-size:10px}.score{grid-template-columns:1fr}.team{font-size:9px}.score-number{font-size:18px}.quote strong{font-size:10px}.art-caption{padding:5px}.art-caption strong{font-size:11px}.art-caption small{display:none}.painting{padding:3px}.monitor-list{gap:4px}}
 @media(max-height:100px){#root{gap:3px;padding:5px}.form,.footer,.empty small,.forecast,.score-caption{display:none}.empty{min-height:22px;gap:3px}.empty-icon{font-size:19px}.quote{padding:3px 0}.metrics{margin-top:3px}.toolbar{font-size:10px}.crest{display:none}}
 `);
 // 所有外来文本都经 textContent；不接受 HTML、远程图片地址或任意导航协议。
 function text(value,fallback=''){return typeof value==='string'?value.slice(0,240):typeof value==='number'&&Number.isFinite(value)?String(value):fallback;}
 function object(value){return value&&typeof value==='object'&&!Array.isArray(value)?value:{};}
 function number(value){return typeof value==='number'&&Number.isFinite(value)?value:null;}
 function display(value,suffix='',digits){const n=number(value);return n===null?'—':(digits===undefined?String(n):n.toFixed(digits))+suffix;}
 function el(tag,value,cls=''){const n=document.createElement(tag);if(value!==undefined)n.textContent=text(value);if(cls)n.className=cls;return n;}
 function button(label,action,cls=''){const n=el('button',label,cls);n.setAttribute('type','button');n.onclick=action;return n;}
 function input(label,value,max=64){const n=el('input');n.setAttribute('aria-label',label);n.setAttribute('placeholder',label);n.setAttribute('maxlength',max);n.value=text(value);return n;}
 function list(data,limit=24){return Array.isArray(data.items)?data.items.slice(0,limit).map(object):[];}
 function url(value){try{const u=new URL(text(value));return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:'';}catch{return '';}}
 const saved=object(GM_getValue('preferences',{})),old=object(initial.config),defaults={city:text(old.city||initial.city,'成都'),platform:'zhihu',sport:'basketball',symbols:'000300,000001,399006',base:'CNY',node:''};
 let preferences={...defaults};for(const key of Object.keys(defaults))if(typeof saved[key]==='string')preferences[key]=saved[key].slice(0,64);
 let serial=0,lastData=null,page=0,amount=1;
 const head=el('div',undefined,'row between toolbar'),title=el('h3',options.name+(info.preview===true?' · 示例':initial.serviceData?' · 自定义':'')),controls=el('div',undefined,'row'),content=el('div',undefined,'content'),footer=el('div',undefined,'footer');
 head.append(title,controls);controls.append(button('↻',()=>load()));controls.children[0].setAttribute('aria-label','刷新'+options.name);root.append(head);
 // 偏好先落到独立存储再发请求，存储失败不半更新当前查询。
 function save(next){try{GM_setValue('preferences',next);preferences=next;page=0;load();return true;}catch{footer.textContent='设置未保存，请检查组件存储空间';return false;}}
 // 查询表单默认折叠；卡片标题按钮展开编辑，保存成功后收起。
 function field(label,key){const form=el('form',undefined,'form'),value=input(label,preferences[key]),apply=button('确定',submit),toggle=button('',()=>{form.hidden=!form.hidden;toggle.setAttribute('aria-expanded',String(!form.hidden));},'edit-toggle');form.hidden=true;toggle.setAttribute('aria-label','编辑'+label);toggle.setAttribute('aria-expanded','false');function caption(){toggle.textContent=key==='city'?preferences.city+'⌄':key==='node'?'筛选':'自选';}caption();controls.append(toggle);form.append(value,apply);function submit(e){if(e)e.preventDefault();const next=value.value.trim().slice(0,64);if(!next&&key!=='node'){footer.textContent='请填写'+label;return;}if(save({...preferences,[key]:next})){form.hidden=true;toggle.setAttribute('aria-expanded','false');caption();}}form.onsubmit=submit;root.append(form);}
 function select(label,key,choices){const n=el('select');n.setAttribute('aria-label',label);for(const [value,name] of choices){const option=el('option',name);option.setAttribute('value',value);n.append(option);}n.value=preferences[key];n.onchange=()=>save({...preferences,[key]:n.value});controls.append(n);return n;}
 if(service==='weather')field('城市','city');
 if(service==='hot'){const tabs=el('div',undefined,'tabs');for(const [value,label] of [['zhihu','知乎'],['bilibili','Bilibili'],['weibo','微博']])tabs.append(button(label,()=>{save({...preferences,platform:value});mark();},preferences.platform===value?'selected':''));function mark(){Array.from(tabs.children).forEach((n,i)=>n.className=['zhihu','bilibili','weibo'][i]===preferences.platform?'selected':'');}root.append(tabs);}
 if(service==='sports')select('赛事类别','sport',[['basketball','篮球'],['football','足球'],['esports','电竞']]);
 if(service==='monitor')field('服务器筛选','node');
 if(service==='stocks')field('股票代码（逗号分隔）','symbols');
 if(service==='rates'){select('基准币种','base',[['CNY','CNY'],['USD','USD'],['EUR','EUR'],['JPY','JPY'],['GBP','GBP'],['HKD','HKD']]);const form=el('div',undefined,'form'),value=input('换算金额','1',16);value.setAttribute('type','number');value.setAttribute('min','0');value.setAttribute('step','any');form.append(value);value.oninput=()=>{const n=Number(value.value);amount=value.value.trim()&&Number.isFinite(n)&&n>=0&&n<=1e12?n:null;if(lastData)render(lastData);};root.append(form);}
 root.append(content,footer);
 // 缺少服务、真实空集与异常分开呈现，不将演示结果回退到真实桌面。
 function empty(message,detail='接入自有数据服务后显示',icon=options.icon){content.replaceChildren();const box=el('div',undefined,'empty');box.append(el('span',icon,'empty-icon'),el('h3',message),el('small',detail));content.append(box);}
 function markTime(result,origin){const updated=text(result.updatedAt);footer.textContent=origin||(updated?'更新于 '+updated:'未提供更新时间');}
 async function load(){const request=++serial;empty('正在获取','请稍候');footer.textContent='';try{
  let result,origin='';if(info.preview===true){result={status:'ok',data:sample()};origin='示例数据 · 非实时';}
  else if(initial.serviceData&&typeof initial.serviceData==='object'){result=initial.serviceData;origin='自定义数据 · 非实时';}
  else if(typeof GM_getService==='function'){
   // 每类服务只发送所需参数，监控名称筛选完全留在本地。
   const params={weather:{city:preferences.city},hot:{platform:preferences.platform},sports:{league:preferences.sport},monitor:{},stocks:{symbols:preferences.symbols},rates:{base:preferences.base},scenery:{},painting:{}};
   result=await GM_getService(service,params[service]);
  }
  else result={status:'unavailable'};
  if(request!==serial)return;result=object(result);
  if(result.status!=='ok'){lastData=null;empty('服务未接入',text(result.message,'等待自有服务提供数据'));return;}
  lastData=object(result.data);render(lastData);markTime(result,origin);
 }catch{if(request!==serial)return;lastData=null;empty('暂时无法获取','点击右上角刷新重试');}}
 // 天气的当前值与三日预报分栏；小尺寸只保留当前值。
 function render(data){content.className='content';content.replaceChildren();
  if(service==='weather'){
   content.className='content weather-content';
   if(number(data.temperature)===null&&!text(data.condition)){empty('暂无数据','当前城市尚无天气结果');return;}
   const weather=el('div',undefined,'weather'),now=el('div',undefined,'current'),main=el('div');main.append(el('small',text(data.city,preferences.city)),el('div',display(data.temperature,'°'),'number'),el('p',text(data.condition)+' '+text(data.air),'weather-meta'));now.append(el('span','☀','weather-symbol'),main);weather.append(now);
   const forecast=el('div',undefined,'forecast');for(const day of (Array.isArray(data.forecast)?data.forecast:[]).slice(0,3).map(object)){const item=el('div',undefined,'forecast-day');item.append(el('span',day.day),el('small',day.condition),el('span',display(day.low,'°')+'/'+display(day.high,'°')));forecast.append(item);}if(forecast.children.length)weather.append(forecast);content.append(weather);if(text(data.summary))content.append(el('small',data.summary));
  }else if(service==='hot'){
   const items=list(data).filter(n=>text(n.title));if(!items.length){empty('暂无数据','这个榜单还没有内容');return;}const topics=el('div',undefined,'topics');for(const [i,item]of items.slice(0,8).entries()){const link=url(item.url),node=link&&typeof GM_openURL==='function'?button('',()=>GM_openURL(link),'topic'):el('div',undefined,'topic');node.append(el('span',String(i+1),'rank'),el('span',item.title,'truncate'));topics.append(node);}content.append(topics);
  }else if(service==='sports'){
   const items=list(data).filter(n=>text(n.home)&&text(n.away));if(!items.length){empty('暂无赛事','当前分类没有比赛');return;}page%=items.length;const match=items[page],score=el('div',undefined,'score');function team(name){const n=el('div',undefined,'team');n.append(el('span',text(name).slice(0,2),'crest'),el('span',name,'truncate'));return n;}const middle=el('div');middle.append(el('div',display(match.homeScore)+' - '+display(match.awayScore),'score-number'),el('small',text(match.league)+' '+text(match.status),'score-caption'));score.append(team(match.home),middle,team(match.away));content.append(score);if(items.length>1)content.append(button('下一场 '+(page+1)+'/'+items.length,()=>{page=(page+1)%items.length;render(data);}));
  }else if(service==='monitor'){
   const items=list(data,50).filter(n=>text(n.name).toLowerCase().includes(preferences.node.toLowerCase())).slice(0,24);if(!items.length){empty('暂无服务器',preferences.node?'没有匹配的服务器':'当前账号没有监控节点');return;}const rows=el('div',undefined,'monitor-list');for(const item of items){const row=el('div'),header=el('div',undefined,'row between'),status=['online','offline'].includes(item.status)?item.status:'unknown';header.append(el('span',text(item.name,'未命名'),'truncate'),el('small',status==='online'?'在线':status==='offline'?'离线':'未知',status));row.append(header);const metrics=el('div',undefined,'metrics');for(const [label,key]of [['CPU','cpu'],['内存','memory'],['磁盘','disk']]){let value=number(item[key]);if(value!==null&&(value<0||value>100))value=null;const metric=el('div',undefined,'metric'),caption=el('small'),track=el('div',undefined,'track'),bar=el('div',undefined,'bar');caption.append(el('span',label),el('span',display(value,'%',1)));bar.style.width=(value??0)+'%';track.append(bar);metric.append(caption,track);metrics.append(metric);}row.append(metrics);if(text(item.updatedAt))row.append(el('small','上报 '+item.updatedAt));rows.append(row);}content.append(rows);
  }else if(service==='stocks'){
   const items=list(data).filter(n=>text(n.symbol)||text(n.name));if(!items.length){empty('暂无数据','尚无所选证券的行情');return;}for(const item of items){const row=el('div',undefined,'quote'),left=el('div'),right=el('div',undefined,'right'),change=number(item.change);left.append(el('strong',text(item.name,item.symbol)),el('small',item.symbol));right.append(el('strong',display(item.price,'',2)),el('small',change===null?'—':(change>0?'+':'')+display(change,'%',2),change>0?'up':change<0?'down':''));row.append(left,right);content.append(row);}
  }else if(service==='rates'){
   const items=list(data).filter(n=>text(n.code)&&number(n.rate)!==null&&n.rate>0);if(!items.length){empty('暂无数据','尚无当前币种的汇率');return;}const rates=el('div',undefined,'rates');for(const item of items){const row=el('div',undefined,'quote rate'),right=el('div',undefined,'right');right.append(el('strong',amount===null?'—':display(item.rate*amount,'',2)),el('small','1 '+text(data.base,preferences.base)+' = '+display(item.rate,'',4)));row.append(el('span',item.code),right);rates.append(row);}content.append(rates);
  }else{
   const image=text(data.image).startsWith('data:')&&typeof data.image==='string'&&data.image.length<=1500000&&/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(data.image)?data.image:'';
   if(!image&&!text(data.title)){empty('服务未接入',service==='painting'?'等待自有画作服务':'等待自有风景服务');return;}
   if(service==='painting')content.className='content painting';const art=el('div',undefined,'art');if(image){const img=el('img');img.setAttribute('src',image);img.setAttribute('alt',text(data.title));art.append(img);}const caption=el('div',undefined,'art-caption');caption.append(el('strong',text(data.title,options.name)),el('small',text(data.subtitle)||text(data.credit)||(!image?'图片尚未提供':'')));art.append(caption);content.append(art);
  }
 }
 // 仅组件库预览调用此处；卡片运行永远不会读取演示行情。
 function sample(){return {
  weather:{city:'成都',temperature:23,condition:'多云',air:'优',summary:'示例天气，不用于出行判断',forecast:[{day:'今天',low:18,high:25,condition:'多云'},{day:'明天',low:19,high:27,condition:'晴'},{day:'后天',low:18,high:24,condition:'多云'}]},
  hot:{items:['今天有哪些值得关注的新发现','让生活慢一点的小习惯','一起看看更辽阔的世界','那些令人心动的日常','科技正在悄悄改变生活','周末适合出发的目的地','在城市里遇见自然','与好奇心同行'].map(title=>({title}))},
  sports:{items:[{home:'湖人',away:'勇士',homeScore:108,awayScore:102,status:'第 4 节 · 02:36',league:'篮球'}]},
  monitor:{items:[{name:'示例服务器',status:'online',cpu:28,memory:42,disk:65}]},
  stocks:{items:[{name:'沪深300',symbol:'000300',price:3986.24,change:.84},{name:'上证指数',symbol:'000001',price:3312.65,change:.62},{name:'创业板指',symbol:'399006',price:2152.17,change:-.31}]},
  rates:{base:'CNY',items:[{code:'USD',rate:.1392},{code:'EUR',rate:.1315},{code:'JPY',rate:21.3675},{code:'HKD',rate:1.0819}]},
  scenery:{title:'山间片刻',subtitle:'示例构图 · 等待风景图片'},painting:{title:'留一幅画的位置',subtitle:'示例画框 · 等待馆藏作品'}
 }[service];}
 load();
}

/** 只返回本模块的八个完整模板；保留旧模板标识以便宿主精确迁移。 */
export function pandaOnlineTemplates(existing=[]){
 const definitions=[
  ['weather','天气','出门之前，看一眼天气','生活','2x4','weather','☀'],
  ['topsearch','话题热榜','把关心的榜单，放在手边','工具','2x4','hot','☷'],
  ['pandaSports','比赛信息','从球场到棋盘，关注今日赛事','娱乐','2x4','sports','♜'],
  ['pandaMonitor','服务器监控','服务器状态与资源趋势，一眼可见','工具','2x4','monitor','▤'],
  ['pandaStocks','股市','一眼查看自选指数与行情','工具','3x3','stocks','↗'],
  ['pandaRates','实时汇率','世界货币，自由切换每一组汇率','工具','2x4','rates','◎'],
  ['pandaScenery','风景','让一次新开页，遇见另一处风景','生活','2x4','scenery','△'],
  ['pandaPainting','每日一画','每天欣赏一幅馆藏画作','生活','2x4','painting','▧']
 ];
 return definitions.map(([id,name,description,category,size,service,icon])=>({id,component:existing.find(item=>item.id===id)?.component||id,name,description,category,size,source:`// ==UserScript==\n// @name ${name}\n// @version 4\n// ==/UserScript==\n// 仅调用 GM_getService 自有服务桥接；缺少服务时显示真实状态。\n// GM_info.preview 为 true 时才启用示例。可修改脚本定制展示。\n(${onlineWidget.toString()})(${JSON.stringify({service,name,icon})});\n`}));
}
