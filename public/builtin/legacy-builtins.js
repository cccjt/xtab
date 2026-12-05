/** 递归下降计算器，仅解析数字与算术符号，不使用 eval / Function。 */
function calculate(source){
 const tokens=source.match(/(?:\d*\.\d+|\d+\.?\d*)|[()+*/%\-]/g)||[];let index=0;
 function value(){const token=tokens[index++];if(token==='-')return -value();if(token==='+')return value();if(token==='('){const result=sum();if(tokens[index++]!==')')throw Error('缺少右括号');return result;}if(token===undefined||!/^(?:\d*\.\d+|\d+\.?\d*)$/.test(token))throw Error('无效数字');return Number(token);}
 function product(){let result=value();while(['*','/','%'].includes(tokens[index])){const op=tokens[index++],next=value();result=op==='*'?result*next:op==='/'?result/next:result%next;}return result;}
 function sum(){let result=product();while(['+','-'].includes(tokens[index])){const op=tokens[index++],next=product();result=op==='+'?result+next:result-next;}return result;}
 const result=sum();if(index!==tokens.length||!Number.isFinite(result))throw Error('算式无效');return result;
}

const builtins={"calculator":function(context){const initial = context.info.data || {};
const config = initial.config || {};
const ui = (function widgetKit(){
 context.style(`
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
 function save(key,value){context.set(key,value);}
 return {el,button,plain,date,lunar,save};
})();
(function calculator(){
 context.style(':root{background:#24282e;color:white}.keys{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}#root{padding:8px}.keys button{background:#3a404a;color:white;padding:7px 2px}.screen{font-size:22px;text-align:right;width:100%;margin-bottom:6px}');let expression='';const screen=ui.el('input',null,{class:'screen','aria-label':'计算表达式'}),keys=ui.el('div',null,{class:'keys'});root.append(screen,keys);screen.oninput=()=>expression=screen.value;
 function press(key){if(key==='C')expression='';else if(key==='⌫')expression=expression.slice(0,-1);else if(key==='='){try{if(!/^[\d.()+*/%\s-]+$/.test(expression))throw Error();const n=calculate(expression);expression=Number.isFinite(n)?String(n):'错误';}catch{expression='错误';}}else expression=(expression==='错误'?'':expression)+key;screen.value=expression;}
 for(const key of ['C','(',')','⌫','7','8','9','/','4','5','6','*','1','2','3','-','0','.','=','+'])keys.append(ui.button(key,()=>press(key)));screen.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();press('=');}};
})();
},"countdown":function(context){const initial = context.info.data || {};
const config = initial.config || {};
const ui = (function widgetKit(){
 context.style(`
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
 function save(key,value){context.set(key,value);}
 return {el,button,plain,date,lunar,save};
})();
(function countdown(){
 context.style(':root{background:#eff5ff}.number{font-size:clamp(20px,14cqw,40px)}@media(max-height:100px){input{display:none}h3{font-size:10px}}');root.className='center';const heading=ui.el('h3','距离下班'),number=ui.el('strong',null,{class:'number'}),input=ui.el('input',null,{type:'time','aria-label':'下班时间'});const oldTime=String(config.workTime?.[1]||'').match(/(\d{2}:\d{2})/);input.value=context.get('leaveTime',config.leaveTime||oldTime?.[1]||'18:00');input.onchange=()=>{ui.save('leaveTime',input.value);tick();};root.append(heading,number,input);
 function tick(){const now=new Date(),[h,m]=input.value.split(':').map(Number),target=new Date();target.setHours(h||0,m||0,0,0);const week=Array.isArray(config.repeatWeek)&&config.repeatWeek.length?config.repeatWeek.map(String):['8'],working=week.includes('8')?(initial.dayoff?.length?!initial.dayoff.includes(ui.date(now)):[1,2,3,4,5].includes(now.getDay())):week.includes(String(now.getDay()));const startMatch=String(config.workTime?.[0]||'09:00').match(/(\d{2}):(\d{2})/),start=new Date();start.setHours(Number(startMatch?.[1]||9),Number(startMatch?.[2]||0),0,0);const seconds=Math.max(0,Math.floor((target-now)/1000)),rest=!working||now<start||!seconds;number.textContent=rest?'休息时间':`${String(Math.floor(seconds/3600)).padStart(2,'0')}:${String(Math.floor(seconds%3600/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;heading.textContent=rest?'好好休息':'距离下班';}tick();setInterval(tick,1000);
})();
},"timestamp":function(context){const initial = context.info.data || {};
const config = initial.config || {};
const ui = (function widgetKit(){
 context.style(`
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
 function save(key,value){context.set(key,value);}
 return {el,button,plain,date,lunar,save};
})();
(function timestamp(){
 root.className='stack';root.append(ui.el('h3','时间戳转换'));const stamp=ui.el('input',null,{'aria-label':'时间戳',placeholder:'秒或毫秒时间戳'}),date=ui.el('input',null,{type:'datetime-local','aria-label':'日期时间'}),result=ui.el('small');stamp.value=String(Math.floor(Date.now()/1000));
 function toDate(){const raw=Number(stamp.value),value=new Date(stamp.value.trim().length<=10?raw*1000:raw);if(!Number.isFinite(value.getTime())){result.textContent='请输入有效时间戳';return;}date.value=new Date(value.getTime()-value.getTimezoneOffset()*60000).toISOString().slice(0,16);result.textContent=value.toLocaleString('zh-CN');}
 root.append(stamp,ui.button('转为日期',toDate),date,ui.button('转为时间戳',()=>{const n=new Date(date.value).getTime();result.textContent=Number.isFinite(n)?`${Math.floor(n/1000)} 秒 / ${n} 毫秒`:'请输入日期';if(Number.isFinite(n))stamp.value=String(Math.floor(n/1000));}),result);toDate();
})();
},"eat":function(context){const initial = context.info.data || {};
const config = initial.config || {};
const ui = (function widgetKit(){
 context.style(`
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
 function save(key,value){context.set(key,value);}
 return {el,button,plain,date,lunar,save};
})();
(function eat(){
 context.style(':root{background:#fff3de}');root.className='center';const name=ui.el('strong',context.get('lastMeal','今天吃什么'),{class:'number'}),menus=ui.el('textarea',null,{'aria-label':'候选菜单'});menus.value=context.get('menus',typeof initial.menus==='string'&&initial.menus.trim()?initial.menus:'米饭 面条 水饺 火锅 沙拉 汉堡');menus.hidden=true;root.append(name,ui.button('帮我选',()=>{const list=menus.value.split(/[\s,，]+/).filter(Boolean);if(!list.length)return;name.textContent=list[Math.floor(Math.random()*list.length)];ui.save('lastMeal',name.textContent);},'primary'),ui.button('编辑菜单',()=>menus.hidden=!menus.hidden),menus);menus.onchange=()=>ui.save('menus',menus.value);
})();
},"2048":function(context){const initial = context.info.data || {};
const config = initial.config || {};
const ui = (function widgetKit(){
 context.style(`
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
 function save(key,value){context.set(key,value);}
 return {el,button,plain,date,lunar,save};
})();
(function game2048(){
 context.style(':root{background:#f4eddf}.board{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;background:#baad9d;padding:5px;border-radius:7px}.tile{aspect-ratio:1;display:grid;place-items:center;border-radius:4px;background:#eee5d7;font-weight:bold;font-size:clamp(12px,7cqw,26px)}');root.tabIndex=0;root.className='stack';let cells=context.get('cells',Array(16).fill(0)),score=context.get('score',0);if(!Array.isArray(cells)||cells.length!==16)cells=Array(16).fill(0);const head=ui.el('div',null,{class:'row between'}),points=ui.el('strong'),board=ui.el('div',null,{class:'board'}),buttons=ui.el('div',null,{class:'row'});head.append(points,ui.button('重来',()=>{cells=Array(16).fill(0);score=0;spawn();spawn();render();}));root.append(head,board,buttons);
 function spawn(){const empty=cells.map((n,i)=>n?null:i).filter(n=>n!==null);if(empty.length)cells[empty[Math.floor(Math.random()*empty.length)]]=Math.random()<.9?2:4;}
 function move(direction){const before=cells.join(',');for(let line=0;line<4;line++){const ids=Array.from({length:4},(_,i)=>direction==='left'?line*4+i:direction==='right'?line*4+3-i:direction==='up'?i*4+line:(3-i)*4+line),values=ids.map(i=>cells[i]).filter(Boolean),merged=[];for(let i=0;i<values.length;i++){let n=values[i];if(n===values[i+1]){n*=2;score+=n;i++;}merged.push(n);}ids.forEach((id,i)=>cells[id]=merged[i]||0);}if(before!==cells.join(',')){spawn();render();}}
 function render(){board.replaceChildren();for(const n of cells){const tile=ui.el('div',n||'',{class:'tile'});if(n>=8){tile.style.background='#f3a55c';tile.style.color='white';}board.append(tile);}points.textContent='2048 · '+score;ui.save('cells',cells);ui.save('score',score);}
 for(const [label,dir] of [['←','left'],['↑','up'],['↓','down'],['→','right']])buttons.append(ui.button(label,()=>move(dir)));root.onkeydown=e=>{const dir={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down'}[e.key];if(dir){e.preventDefault();move(dir);}};if(!cells.some(Boolean)){spawn();spawn();}render();
})();
},"dino":function(context){const initial = context.info.data || {};
const config = initial.config || {};
const ui = (function widgetKit(){
 context.style(`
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
 function save(key,value){context.set(key,value);}
 return {el,button,plain,date,lunar,save};
})();
(function dino(){
 context.style(':root{background:#f7f7f7}#root{padding:8px;display:flex;flex-direction:column}canvas{width:100%;flex:1;min-height:40px}');root.tabIndex=0;const canvas=ui.el('canvas',null,{width:480,height:180}),status=ui.el('small','点击或空格跳跃'),context=canvas.getContext('2d');root.append(status,canvas);let y=0,velocity=0,x=480,score=0,playing=false,last=0;
 function jump(){if(!playing){playing=true;x=480;score=0;y=0;}if(y===0)velocity=9;root.focus();}canvas.onclick=jump;root.onkeydown=e=>{if(e.code==='Space'){e.preventDefault();jump();}};
 function frame(time){const delta=Math.min(2,(time-last)/16||1);last=time;if(playing){y=Math.max(0,y+velocity*delta);velocity-=.5*delta;x-=(4+score/100)*delta;if(x<-20){x=480+Math.random()*100;score++;}if(x<65&&x>25&&y<25){playing=false;ui.save('best',Math.max(score,context.get('best',0)));}}context.clearRect(0,0,480,180);context.fillStyle='#777';context.fillRect(0,150,480,2);context.fillStyle='#505a50';context.fillRect(40,120-y,24,30);context.fillRect(55,110-y,20,15);context.fillStyle='#60865c';context.fillRect(x,120,12,30);status.textContent=`得分 ${score} · 最佳 ${context.get('best',0)} · ${playing?'空格跳跃':'点击开始'}`;requestAnimationFrame(frame);}requestAnimationFrame(frame);
})();
},"movieCalendar":function(context){const initial = context.info.data || {};
const config = initial.config || {};
const ui = (function widgetKit(){
 context.style(`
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
 function save(key,value){context.set(key,value);}
 return {el,button,plain,date,lunar,save};
})();
(function offline(){
 context.style(':root{background:#22394d;color:white}');root.className='center';const name=context.info.name||'组件';root.append(ui.el('h3',name));if(initial.template==='weather')root.append(ui.el('strong','—°',{class:'number'}));else if(initial.template==='movieCalendar')root.append(ui.el('strong',new Date().getDate(),{class:'number'}));else root.append(ui.el('p','百度 · 微博 · 抖音'));root.append(ui.el('small',name+'服务未接入'));
})();
}};
/** 旧独有组件的固定函数入口，状态仍纳入原生组件快照。 */
export function mountLegacyBuiltin(id,root,legacy,storage){const key='newtab:legacy:'+id;let state;try{state=JSON.parse(storage.getItem(key)||'null')||legacy.storage||{};}catch{state={};}builtins[id]?.({info:{data:legacy.data||{}},get:(key,fallback)=>state[key]??fallback,set:(field,value)=>{state[field]=value;storage.setItem(key,JSON.stringify(state));},style:css=>{const style=document.createElement('style');style.textContent=css;document.head.append(style);}});}
