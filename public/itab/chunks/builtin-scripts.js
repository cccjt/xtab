import {pandaCoreTemplates} from './panda-core.js?v=mxboaymd';
import {PANDA_EXTRAS} from './panda-extras.js?v=mxboaymd';
import {pandaOnlineTemplates} from './panda-online.js?v=mxboaymd';
// 模板函数仅序列化为源码；实际执行全部发生在通用脚本沙箱。
function widgetKit(){
 GM_addStyle(`
  :root{font-family:"Microsoft YaHei",sans-serif;color:#263445;background:#f7f9fc}
  #root{height:100%;overflow:auto;container-type:inline-size;padding:12px}
  *{box-sizing:border-box}button,input,textarea,select{font:inherit;color:inherit}
  button{border:0;border-radius:8px;background:#e8edf5;padding:5px 9px;cursor:pointer}
  button:hover{filter:brightness(.96)}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid #1890ff}
  input,textarea,select{border:1px solid #dbe3ee;border-radius:7px;background:#ffffffb3;padding:6px;min-width:0;max-width:100%}
  textarea{resize:vertical;width:100%;min-height:80px}h3,p{margin:0}h3{font-size:14px;font-weight:500}
  small{font-size:11px;opacity:.65}.row{display:flex;align-items:center;gap:6px}.between{justify-content:space-between}
  .stack{display:flex;flex-direction:column;gap:8px}.center{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:8px}
  .primary{background:#1890ff;color:white}.number{font-size:clamp(24px,23cqw,60px);font-weight:600;line-height:1.1;font-variant-numeric:tabular-nums}
  .muted{opacity:.6}.fill{flex:1;min-width:0}.card{padding:8px;background:#ffffff70;border-radius:8px}
  @container(max-width:90px){.optional{display:none}button{padding:3px}.number{font-size:22px}}
  @media(max-width:90px){#root{padding:4px}.optional{display:none}.number{font-size:22px}.center{gap:2px}}
 `);
 // 用户内容使用 textContent 或表单 value，不插入动态 HTML。
 function el(tag,text,attributes={}){const node=document.createElement(tag);if(text!==null&&text!==undefined)node.textContent=String(text);for(const [key,value] of Object.entries(attributes)){if(key==='class')node.className=value;else node.setAttribute(key,String(value));}return node;}
 function button(text,action,cls=''){const node=el('button',text,{type:'button',class:cls});node.onclick=action;return node;}
 function plain(html){const doc=new DOMParser().parseFromString(String(html||''),'text/html');return doc.body.textContent||'';}
 function date(value=new Date()){const d=new Date(value),pad=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;}
 function lunar(d){try{return new Intl.DateTimeFormat('zh-CN-u-ca-chinese',{month:'long',day:'numeric'}).format(d);}catch{return '';}}
 function save(key,value){GM_setValue(key,value);}
 return {el,button,plain,date,lunar,save};
}

/** 时钟支持秒显示；样式和格式均直接写在可编辑脚本里。 */
function clock(){
 GM_addStyle(':root{color:white;background:#111}#root{padding:6px}');root.className='center';
 const number=ui.el('strong',null,{class:'number'}),day=ui.el('small');root.append(number,day);
 let seconds=GM_getValue('seconds',initial.showSecond??false);
 function tick(){const now=new Date();number.textContent=now.toLocaleTimeString('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit',...(seconds?{second:'2-digit'}:{})});day.textContent=now.toLocaleDateString('zh-CN',{month:'2-digit',day:'2-digit',weekday:'short'});}
 root.onclick=()=>{seconds=!seconds;ui.save('seconds',seconds);tick();};tick();setInterval(tick,1000);
}

/** 日历可翻月，今日与农历随时间刷新。 */
function calendar(){
 GM_addStyle('#root{padding:0;background:white}.calendar-head{background:#ff6169;color:white;padding:7px}.days{display:grid;grid-template-columns:repeat(7,1fr);gap:2px;padding:5px;text-align:center;font-size:11px}.days span{padding:3px 0}.today{background:#ff6169;color:white;border-radius:5px}.calendar-big{text-align:center;padding:8px}.month-grid{display:none}@container(min-width:220px){.month-grid{display:block}.calendar-big{display:none}}@media(max-width:90px){.calendar-head,.calendar-big small{display:none}.calendar-big{padding:4px}.calendar-big p{font-size:10px}.calendar-big strong{font-size:24px}}');
 let view=new Date();
 function render(){const now=new Date();root.replaceChildren();const header=ui.el('div',null,{class:'row between calendar-head'});header.append(ui.button('‹',()=>{view=new Date(view.getFullYear(),view.getMonth()-1,1);render();}),ui.el('span',`${view.getFullYear()}年${view.getMonth()+1}月`),ui.button('›',()=>{view=new Date(view.getFullYear(),view.getMonth()+1,1);render();}));root.append(header);
  const big=ui.el('div',null,{class:'calendar-big'});big.append(ui.el('strong',now.getDate(),{class:'number'}),ui.el('p',now.toLocaleDateString('zh-CN',{weekday:'long'})),ui.el('small',ui.lunar(now)));root.append(big);
  const wrap=ui.el('div',null,{class:'month-grid'}),days=ui.el('div',null,{class:'days'});for(const name of '日一二三四五六')days.append(ui.el('small',name));for(let i=0;i<new Date(view.getFullYear(),view.getMonth(),1).getDay();i++)days.append(ui.el('span',''));for(let n=1;n<=new Date(view.getFullYear(),view.getMonth()+1,0).getDate();n++){const d=new Date(view.getFullYear(),view.getMonth(),n);days.append(ui.el('span',n,{class:ui.date(d)===ui.date(now)?'today':''}));}wrap.append(days,ui.button('回到今天',()=>{view=new Date();render();}));root.append(wrap);
 }render();setInterval(render,60000);
}

/** 便签保留原始字段，编辑按单条记录保存，避免大历史数据挤占修改存储。 */
function notes(){
 GM_addStyle(':root{background:#fff7d5}#root{padding:10px}.note-title{background:#ffc857}.note-row{width:100%;text-align:left;background:#ffffff80;padding:8px}');
 const originals=(initial.notes||[]).filter(n=>n&&n._meta!=='sync'&&!n.deleted),added=GM_getValue('addedNotes',[]);
 // 正文累积保存每次编辑的差量，多处小修改无需重复写入中间原文。
 function patches(note){return note.contentPatches||(note.contentPatch?[note.contentPatch]:[]);}
 function text(note){return patches(note).reduce((raw,patch)=>raw.slice(0,patch.start)+patch.insert+raw.slice(patch.start+patch.remove),ui.plain(note.content));}
 function difference(before,after){let start=0,end=0;while(start<before.length&&start<after.length&&before[start]===after[start])start++;while(end<before.length-start&&end<after.length-start&&before[before.length-1-end]===after[after.length-1-end])end++;return {start,remove:before.length-start-end,insert:after.slice(start,after.length-end)};}
 function all(){return [...originals,...added].map((n,i)=>({...n,...GM_getValue('note:'+String(n.id??i),{})})).filter(n=>!n.deleted);}
 function list(){root.replaceChildren();root.className='stack';const head=ui.el('div',null,{class:'row between'});head.append(ui.el('h3','备忘录'),ui.button('+',()=>edit({id:crypto.randomUUID(),title:'',content:''},true)));root.append(head);const rows=all();if(!rows.length)root.append(ui.el('small','点击 + 写下第一条便签'));for(const n of rows)root.append(ui.button(n.title||ui.plain(n.content).slice(0,30)||'未命名',()=>edit(n),'note-row'));}
 function edit(note,isNew=false){root.replaceChildren();const title=ui.el('input',null,{placeholder:'标题','aria-label':'便签标题',maxlength:100}),body=ui.el('textarea',null,{'aria-label':'便签正文'});title.value=note.title||'';body.value=text(note);const actions=ui.el('div',null,{class:'row'});actions.append(ui.button('返回',list),ui.button('保存',()=>{const baseline=[...originals,...added].find(n=>n.id===note.id)||{title:'',content:''},next={ut:Date.now()};if(title.value!==baseline.title)next.title=title.value;if(body.value!==ui.plain(baseline.content))next.contentPatches=[...patches(note),...(body.value!==text(note)?[difference(text(note),body.value)]:[])];ui.save('note:'+note.id,next);if(isNew){added.push({id:note.id,title:'',content:''});ui.save('addedNotes',added);}list();},'primary'));if(!isNew)actions.append(ui.button('移除',()=>{ui.save('note:'+note.id,{deleted:true});list();}));root.append(title,body,actions);}
 list();
}

/** 待办按条目覆盖原记录，保留完成状态、分组及日期等字段。 */
function todo(){
 const originals=initial.todos||[];let added=GM_getValue('addedTodos',[]);
 function render(){root.replaceChildren();root.className='stack';const head=ui.el('div',null,{class:'row between'});head.append(ui.el('h3','待办事项'));root.append(head);const form=ui.el('form',null,{class:'row'}),input=ui.el('input',null,{placeholder:'添加待办','aria-label':'待办内容',class:'fill',maxlength:200});form.append(input,ui.button('+',add));form.onsubmit=e=>{e.preventDefault();add();};function add(){if(!input.value.trim())return;added=[...added,{id:crypto.randomUUID(),content:input.value.trim(),done:false}];ui.save('addedTodos',added);render();}root.append(form);
  for(const [index,original] of [...originals,...added].entries()){const id=String(original.id??index),task={...original,...GM_getValue('todo:'+id,{})};if(task.deleted)continue;const row=ui.el('label',null,{class:'row card'}),check=ui.el('input',null,{type:'checkbox','aria-label':task.content||task.text||'待办'});check.checked=!!task.done;check.onchange=()=>{ui.save('todo:'+id,{...task,done:check.checked});render();};const text=ui.el('span',task.content||task.text||'',{class:'fill'});if(task.done)text.style.textDecoration='line-through';row.append(check,text,ui.button('×',()=>{ui.save('todo:'+id,{...task,deleted:true});render();}));root.append(row);}
 }render();
}

/** 下班倒计时，时间保存在本组件，可直接在代码中调整默认值。 */
function countdown(){
 GM_addStyle(':root{background:#eff5ff}.number{font-size:clamp(20px,14cqw,40px)}@media(max-height:100px){input{display:none}h3{font-size:10px}}');root.className='center';const heading=ui.el('h3','距离下班'),number=ui.el('strong',null,{class:'number'}),input=ui.el('input',null,{type:'time','aria-label':'下班时间'});const oldTime=String(config.workTime?.[1]||'').match(/(\d{2}:\d{2})/);input.value=GM_getValue('leaveTime',config.leaveTime||oldTime?.[1]||'18:00');input.onchange=()=>{ui.save('leaveTime',input.value);tick();};root.append(heading,number,input);
 function tick(){const now=new Date(),[h,m]=input.value.split(':').map(Number),target=new Date();target.setHours(h||0,m||0,0,0);const week=Array.isArray(config.repeatWeek)&&config.repeatWeek.length?config.repeatWeek.map(String):['8'],working=week.includes('8')?(initial.dayoff?.length?!initial.dayoff.includes(ui.date(now)):[1,2,3,4,5].includes(now.getDay())):week.includes(String(now.getDay()));const startMatch=String(config.workTime?.[0]||'09:00').match(/(\d{2}):(\d{2})/),start=new Date();start.setHours(Number(startMatch?.[1]||9),Number(startMatch?.[2]||0),0,0);const seconds=Math.max(0,Math.floor((target-now)/1000)),rest=!working||now<start||!seconds;number.textContent=rest?'休息时间':`${String(Math.floor(seconds/3600)).padStart(2,'0')}:${String(Math.floor(seconds%3600/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;heading.textContent=rest?'好好休息':'距离下班';}tick();setInterval(tick,1000);
}

/** 倒数日沿用旧目标日期、标题与颜色，支持卡片内调整日期。 */
function daysMatter(){
 const target=GM_getValue('target',config.target||ui.date(new Date(Date.now()+86400000*30))),input=ui.el('input',null,{type:'date','aria-label':'目标日期'});input.value=String(target).replace(/^(\d{4})-(\d{1,2})-(\d{1,2})$/,(all,y,m,d)=>`${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}`);root.className='center';root.style.backgroundColor=/^#[\da-f]{3,8}$/i.test(config.bgColor||'')?config.bgColor:'#273448';root.style.color=config.textColor||'#fff';
 const title=ui.el('h3',config.title||config.name||'值得期待的一天'),number=ui.el('strong',null,{class:'number'}),caption=ui.el('small');root.append(title,number,caption,input);input.onchange=()=>{ui.save('target',input.value);tick();};
 function tick(){const now=new Date(),d=new Date(input.value+'T00:00:00');if(config.repeat==='year'){d.setFullYear(now.getFullYear());if(d<now)d.setFullYear(d.getFullYear()+1);}const diff=Math.ceil((d-new Date(ui.date(now)+'T00:00:00'))/86400000);number.textContent=Number.isFinite(diff)?Math.abs(diff):'—';caption.textContent=diff<0?'已经过去 / 天':'还有 / 天';}tick();setInterval(tick,60000);
}

/** 计算器仅接受数字与四则运算，不执行输入中的其他表达式。 */
function calculator(){
 GM_addStyle(':root{background:#24282e;color:white}.keys{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}#root{padding:8px}.keys button{background:#3a404a;color:white;padding:7px 2px}.screen{font-size:22px;text-align:right;width:100%;margin-bottom:6px}');let expression='';const screen=ui.el('input',null,{class:'screen','aria-label':'计算表达式'}),keys=ui.el('div',null,{class:'keys'});root.append(screen,keys);screen.oninput=()=>expression=screen.value;
 function press(key){if(key==='C')expression='';else if(key==='⌫')expression=expression.slice(0,-1);else if(key==='='){try{if(!/^[\d.()+*/%\s-]+$/.test(expression))throw Error();const n=Function('"use strict";return ('+expression+')')();expression=Number.isFinite(n)?String(n):'错误';}catch{expression='错误';}}else expression=(expression==='错误'?'':expression)+key;screen.value=expression;}
 for(const key of ['C','(',')','⌫','7','8','9','/','4','5','6','*','1','2','3','-','0','.','=','+'])keys.append(ui.button(key,()=>press(key)));screen.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();press('=');}};
}

/** 时间戳双向转换，明确区分秒与毫秒。 */
function timestamp(){
 root.className='stack';root.append(ui.el('h3','时间戳转换'));const stamp=ui.el('input',null,{'aria-label':'时间戳',placeholder:'秒或毫秒时间戳'}),date=ui.el('input',null,{type:'datetime-local','aria-label':'日期时间'}),result=ui.el('small');stamp.value=String(Math.floor(Date.now()/1000));
 function toDate(){const raw=Number(stamp.value),value=new Date(stamp.value.trim().length<=10?raw*1000:raw);if(!Number.isFinite(value.getTime())){result.textContent='请输入有效时间戳';return;}date.value=new Date(value.getTime()-value.getTimezoneOffset()*60000).toISOString().slice(0,16);result.textContent=value.toLocaleString('zh-CN');}
 root.append(stamp,ui.button('转为日期',toDate),date,ui.button('转为时间戳',()=>{const n=new Date(date.value).getTime();result.textContent=Number.isFinite(n)?`${Math.floor(n/1000)} 秒 / ${n} 毫秒`:'请输入日期';if(Number.isFinite(n))stamp.value=String(Math.floor(n/1000));}),result);toDate();
}

/** 菜单与随机结果仅在当前实例保存。 */
function eat(){
 GM_addStyle(':root{background:#fff3de}');root.className='center';const name=ui.el('strong',GM_getValue('lastMeal','今天吃什么'),{class:'number'}),menus=ui.el('textarea',null,{'aria-label':'候选菜单'});menus.value=GM_getValue('menus',typeof initial.menus==='string'&&initial.menus.trim()?initial.menus:'米饭 面条 水饺 火锅 沙拉 汉堡');menus.hidden=true;root.append(name,ui.button('帮我选',()=>{const list=menus.value.split(/[\s,，]+/).filter(Boolean);if(!list.length)return;name.textContent=list[Math.floor(Math.random()*list.length)];ui.save('lastMeal',name.textContent);},'primary'),ui.button('编辑菜单',()=>menus.hidden=!menus.hidden),menus);menus.onchange=()=>ui.save('menus',menus.value);
}

/** 世界时钟使用浏览器时区数据库，无网络请求。 */
function worldClock(){
 root.className='stack';const oldZones=Array.isArray(initial.worldClock)?initial.worldClock.map(city=>city.code).filter(Boolean):[],fallback=oldZones.length?oldZones:Array.isArray(initial.zones)&&initial.zones.length&&initial.zones.every(z=>typeof z==='string')?initial.zones:['Asia/Shanghai','Europe/London','America/New_York'];let zones=GM_getValue('zones',fallback);const list=ui.el('div',null,{class:'stack'}),input=ui.el('input',null,{'aria-label':'时区列表',placeholder:'Asia/Shanghai, Europe/London'});input.value=zones.join(', ');const message=ui.el('small');root.append(ui.el('h3','世界时钟'),list,input,ui.button('应用时区',()=>{const next=input.value.split(',').map(z=>z.trim()).filter(Boolean);try{for(const zone of next)new Intl.DateTimeFormat('zh-CN',{timeZone:zone}).format();if(!next.length)throw Error();zones=next;ui.save('zones',zones);message.textContent='';tick();}catch{message.textContent='请输入有效时区名称';}}),message);
 function tick(){list.replaceChildren();for(const zone of zones){const row=ui.el('div',null,{class:'row between card'});row.append(ui.el('small',zone.split('/').at(-1)),ui.el('strong',new Date().toLocaleTimeString('zh-CN',{timeZone:zone,hour:'2-digit',minute:'2-digit',hour12:false})));list.append(row);}}tick();setInterval(tick,1000);
}

/** 2048 的棋盘和分数属于当前卡片，支持方向键和触屏按钮。 */
function game2048(){
 GM_addStyle(':root{background:#f4eddf}.board{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;background:#baad9d;padding:5px;border-radius:7px}.tile{aspect-ratio:1;display:grid;place-items:center;border-radius:4px;background:#eee5d7;font-weight:bold;font-size:clamp(12px,7cqw,26px)}');root.tabIndex=0;root.className='stack';let cells=GM_getValue('cells',Array(16).fill(0)),score=GM_getValue('score',0);if(!Array.isArray(cells)||cells.length!==16)cells=Array(16).fill(0);const head=ui.el('div',null,{class:'row between'}),points=ui.el('strong'),board=ui.el('div',null,{class:'board'}),buttons=ui.el('div',null,{class:'row'});head.append(points,ui.button('重来',()=>{cells=Array(16).fill(0);score=0;spawn();spawn();render();}));root.append(head,board,buttons);
 function spawn(){const empty=cells.map((n,i)=>n?null:i).filter(n=>n!==null);if(empty.length)cells[empty[Math.floor(Math.random()*empty.length)]]=Math.random()<.9?2:4;}
 function move(direction){const before=cells.join(',');for(let line=0;line<4;line++){const ids=Array.from({length:4},(_,i)=>direction==='left'?line*4+i:direction==='right'?line*4+3-i:direction==='up'?i*4+line:(3-i)*4+line),values=ids.map(i=>cells[i]).filter(Boolean),merged=[];for(let i=0;i<values.length;i++){let n=values[i];if(n===values[i+1]){n*=2;score+=n;i++;}merged.push(n);}ids.forEach((id,i)=>cells[id]=merged[i]||0);}if(before!==cells.join(',')){spawn();render();}}
 function render(){board.replaceChildren();for(const n of cells){const tile=ui.el('div',n||'',{class:'tile'});if(n>=8){tile.style.background='#f3a55c';tile.style.color='white';}board.append(tile);}points.textContent='2048 · '+score;ui.save('cells',cells);ui.save('score',score);}
 for(const [label,dir] of [['←','left'],['↑','up'],['↓','down'],['→','right']])buttons.append(ui.button(label,()=>move(dir)));root.onkeydown=e=>{const dir={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down'}[e.key];if(dir){e.preventDefault();move(dir);}};if(!cells.some(Boolean)){spawn();spawn();}render();
}

/** 小恐龙使用本地画布；暂停与编辑由通用卡片工具条处理。 */
function dino(){
 GM_addStyle(':root{background:#f7f7f7}#root{padding:8px;display:flex;flex-direction:column}canvas{width:100%;flex:1;min-height:40px}');root.tabIndex=0;const canvas=ui.el('canvas',null,{width:480,height:180}),status=ui.el('small','点击或空格跳跃'),context=canvas.getContext('2d');root.append(status,canvas);let y=0,velocity=0,x=480,score=0,playing=false,last=0;
 function jump(){if(!playing){playing=true;x=480;score=0;y=0;}if(y===0)velocity=9;root.focus();}canvas.onclick=jump;root.onkeydown=e=>{if(e.code==='Space'){e.preventDefault();jump();}};
 function frame(time){const delta=Math.min(2,(time-last)/16||1);last=time;if(playing){y=Math.max(0,y+velocity*delta);velocity-=.5*delta;x-=(4+score/100)*delta;if(x<-20){x=480+Math.random()*100;score++;}if(x<65&&x>25&&y<25){playing=false;ui.save('best',Math.max(score,GM_getValue('best',0)));}}context.clearRect(0,0,480,180);context.fillStyle='#777';context.fillRect(0,150,480,2);context.fillStyle='#505a50';context.fillRect(40,120-y,24,30);context.fillRect(55,110-y,20,15);context.fillStyle='#60865c';context.fillRect(x,120,12,30);status.textContent=`得分 ${score} · 最佳 ${GM_getValue('best',0)} · ${playing?'空格跳跃':'点击开始'}`;requestAnimationFrame(frame);}requestAnimationFrame(frame);
}

/** 未接入的在线组件保留状态，可在源码内自行编写展示内容。 */
function offline(){
 GM_addStyle(':root{background:#22394d;color:white}');root.className='center';const name=GM_info.name||'组件';root.append(ui.el('h3',name));if(initial.template==='weather')root.append(ui.el('strong','—°',{class:'number'}));else if(initial.template==='movieCalendar')root.append(ui.el('strong',new Date().getDate(),{class:'number'}));else root.append(ui.el('p','百度 · 微博 · 抖音'));root.append(ui.el('small',name+'服务未接入'));
}

const definitions=[
 ['clock','时钟','为桌面留一块专注时间的空间','生活',clock,'2x2'],
 ['calendar','日历','日期、农历与月历，一眼可见','生活',calendar,'2x2'],
 ['calculator','计算器','简单计算，随时开始','工具',calculator,'3x3'],
 ['worldClock','世界时钟','把不同时区放在同一张桌面','工具',worldClock,'3x3'],
 ['notes','备忘录','随手记下灵感与重要的小事','效率',notes,'2x2'],
 ['todo','待办事项','让今天的每一件事都有着落','效率',todo,'3x3'],
 ['countdown','下班倒计时','距离休息还有多久','生活',countdown,'2x4'],
 ['daysMatter','倒数日','记住值得期待的日子','生活',daysMatter,'2x2'],
 ['timestamp','时间戳','时间与时间戳转换','工具',timestamp,'3x3'],
 ['eat','今天吃什么','给纠结的午餐一个灵感','生活',eat,'2x2'],
 ['2048','2048','休息一下，试试数字拼图','娱乐',game2048,'3x3'],
 ['dino','小恐龙','一段轻松的桌面小游戏','娱乐',dino,'2x4'],
 ['weather','天气','天气服务状态，可编辑展示脚本','生活',offline,'2x2'],
 ['topsearch','热搜榜','热搜服务状态，可编辑展示脚本','工具',offline,'2x4'],
 ['movieCalendar','电影日历','电影服务状态，可编辑展示脚本','生活',offline,'2x2']
];
// 源码包含公共辅助函数和完整实现，不依赖宿主私有组件或动态导入。
export const LEGACY_BUILTINS=definitions.map(([id,name,description,category,implementation,size])=>({id,component:id,name,description,category,size,source:`// ==UserScript==\n// @name ${name}\n// @version 1\n// ==/UserScript==\n// 可直接修改本脚本；仅影响当前桌面组件。\n// GM_info.data 保留转换前的数据；GM_setValue 保存本实例的修改。\nconst initial = GM_info.data || {};\nconst config = initial.config || {};\nconst ui = (${widgetKit.toString()})();\n(${implementation.toString()})();\n`}));

// 同名模板替换为新外观，独有功能保留；所有实例仍保存完整脚本。
const pandaTemplates=[...pandaCoreTemplates(LEGACY_BUILTINS),...pandaOnlineTemplates(LEGACY_BUILTINS),...PANDA_EXTRAS];
const mergedTemplates=new Map(LEGACY_BUILTINS.map(item=>[item.id,item]));
for(const item of pandaTemplates)mergedTemplates.set(item.id,item);
export const BUILTINS=[...mergedTemplates.values()];
