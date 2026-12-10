import {_ as h,_ as v,T as Teleport,s as ref,c as computed,b as watch,n as nextTick,v as unmounted} from './vendor-vue-QiEyXJYV.js?v=v118';
import {dialogIcon} from './global-DJKr6lOz.js?v=v118';
import {b as nav,m as active,i as grid} from './globStorageState-Ci2MglOw.js?v=v118';
import ScriptWidget from './script-widget.js?v=v118';
import BuiltinWidget from './builtin-widget.js?v=v118';
import {BUILTINS,createBuiltin} from './builtin-migration.js?v=v118';
import {parseSize,layoutBounds,fitLayout,changeLayoutBound,measureSizeLimits} from './icon-size.js?v=v118';
import {componentSizeBounds} from './icon-size-controls.js?v=v118';
import {websiteUrl,scriptSource,scriptMetadata,SCRIPT_EXAMPLE,SCRIPT_AI_PROMPT} from './script-model.js?v=v118';
import {createDebugSession,scriptDebugPrompt} from './script-debug.js?v=v118';

// 只展示现有离线目录，新增在线组件必须先接入自有服务端。
const catalog=BUILTINS;

/** 无侧栏组件库及网址/脚本编辑表单，沿用原版添加和保存通道。 */
export default {setup(){
 const full=ref(false),capacity=ref({w:1,h:1}),bounds=ref({min:{w:1,h:1},max:{w:1,h:1}});
 function measure(){const limits=measureSizeLimits(grid.value),floor=kind.value==='script'?2:1;capacity.value={w:Math.max(floor,limits.w),h:Math.max(floor,limits.h)};}
 // 编辑器和右键菜单共享最小跨度，缩窄页面也不把脚本保存成一格。
 function currentBounds(value=bounds.value){return componentSizeBounds(value,capacity.value,kind.value==='script'?'xtabScript':'');}
 window.addEventListener('resize',measure);watch(grid,measure,{deep:true});
 const rows=new Map(catalog.map(item=>[item.id,createBuiltin(item.id)])),selectedSizes=ref(Object.fromEntries(catalog.map(item=>[item.id,item.size])));
 const groups=nav(),mode=ref('library'),kind=ref('url'),query=ref(''),category=ref('全部'),target=ref(active.value),name=ref(''),url=ref(''),glyph=ref(''),color=ref('#1890ff'),source=ref(SCRIPT_EXAMPLE),error=ref(''),added=ref(''),preview=ref(null),editor=ref(null),busy=ref(false),dialog=ref();let previousFocus,noticeTimer,bodyOverflow='',specTimer,copyTimer;
 const spec=ref({open:false,left:0,top:0,width:420,maxHeight:420}),copied=ref(false);
 const debugStatus=ref({status:'closed'}),previewHost=ref(),previewBox=ref(),previewLayout=ref({});let debugSession=null,previewRequest=0,sourceVersion=0;
 // 自定义窗口即连接作用域；退出后旧命令和异步预览都不能写回。
 function stopDebug(){previewRequest++;debugSession?.stop();debugSession=null;}
 function startDebug(){if(debugSession)return;debugSession=createDebugSession({onCommand:debugCommand,onState:value=>debugStatus.value=value});debugSession.start();}
 function leaveCustom(){stopDebug();mode.value='library';preview.value=null;}
 function prompt(){return debugSession?scriptDebugPrompt(debugSession,location.origin):SCRIPT_AI_PROMPT;}
 // 帮助后显示连接结果，形状与颜色同时区分状态，悬停可查看详情。
 function debugIndicator(){const connected=debugStatus.value.status==='connected',label=connected?'调试已连接':'调试未连接';return h('span',{class:['xtab-debug-status',connected?'is-connected':''],role:'img','aria-label':label,title:label+'：'+(debugStatus.value.message||'等待 AI IDE 启动本地服务')},[h('svg',{viewBox:'0 0 20 20',width:16,height:16,fill:'none',stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},[h('circle',{cx:10,cy:10,r:7.5}),h('path',{d:connected?'m6.5 10 2.3 2.3 4.7-4.6':'m7.5 7.5 5 5m0-5-5 5'})])]);}
 function debugReceiver(id){return event=>{if(preview.value?.id===id)debugSession?.publish({...event,preview:id,version:preview.value.config.debugVersion});};}
 async function debugCommand(command,signal){
  if(signal.aborted||!dialogIcon.visible||mode.value!=='custom')throw Error('自定义窗口已关闭');
  const params=command.params||{};
  if(command.method==='status')return {kind:kind.value,version:sourceVersion,preview:previewHost.value?.status?.()||null,error:error.value};
  if(command.method==='source.get')return {code:source.value,version:sourceVersion};
  if(editor.value&&editor.value.component!=='xtabScript')throw Error('当前正在编辑网址，请打开脚本组件');
  if(command.method==='source.set'){
   if(typeof params.code!=='string')throw Error('code 必须为字符串');
   kind.value='script';source.value=params.code;measure();bounds.value=currentBounds();
   if(!await runPreview())throw Error(error.value||'预览已取消');return {version:sourceVersion,preview:preview.value?.id};
  }
  if(command.method==='run'){kind.value='script';if(!await runPreview())throw Error(error.value||'预览已取消');return {version:sourceVersion,preview:preview.value?.id};}
  if(command.method==='stop'){previewRequest++;await previewHost.value?.stop?.();if(!signal.aborted)preview.value=null;return {stopped:true};}
  if(command.method==='view'){if(!previewHost.value)throw Error('请先运行预览');await previewHost.value.changeView(params.view);return {view:params.view};}
  if(command.method==='resize'){
   if(!preview.value||![params.width,params.height].every(value=>Number.isFinite(value)&&value>=80&&value<=4096))throw Error('请先运行预览，宽高须在 80–4096 像素之间');
   previewLayout.value={width:params.width+'px',height:params.height+'px',maxWidth:'none'};await nextTick();return {width:previewBox.value?.clientWidth,height:previewBox.value?.clientHeight};
  }
  throw Error('不支持的调试方法');
 }
 const filtered=computed(()=>catalog.filter(item=>(category.value==='全部'||item.category===category.value)&&(!query.value||`${item.name}${item.description}`.includes(query.value.trim()))));
 function close(){stopDebug();dialogIcon.visible=false;preview.value=null;spec.value={...spec.value,open:false};copied.value=false;clearTimeout(specTimer);clearTimeout(copyTimer);if(previousFocus?.isConnected)previousFocus.focus();}
 function reset(){full.value=false;mode.value='library';query.value='';category.value='全部';target.value=active.value;error.value='';added.value='';preview.value=null;editor.value=null;}
 function custom(){measure();bounds.value=layoutBounds(null,capacity.value);mode.value='custom';kind.value='url';name.value='';url.value='';glyph.value='';color.value='#1890ff';source.value=SCRIPT_EXAMPLE;error.value='';preview.value=null;editor.value=null;previewLayout.value={};startDebug();}
 function edit(item){if(item.component==='xtabBuiltin'){close();window.dispatchEvent(new CustomEvent('xtab:builtin-config',{detail:item}));return;}custom();kind.value=item.component==='xtabScript'?'script':'url';name.value=item.name;source.value=item.config?.sourceScript||'';url.value=item.url||'';glyph.value=item.iconText||'';color.value=item.backgroundColor||'#1890ff';bounds.value=layoutBounds(item.layoutBounds,capacity.value);editor.value=item;}
 watch(()=>dialogIcon.visible,async visible=>{if(!visible){stopDebug();preview.value=null;document.body.style.overflow=bodyOverflow;return;}bodyOverflow=document.body.style.overflow;document.body.style.overflow='hidden';previousFocus=document.activeElement;reset();const item=dialogIcon.data?.editCustom||dialogIcon.data?.editScript;if(item)edit(item);dialogIcon.data=null;await nextTick();dialog.value?.focus();},{immediate:true});
 // 编辑器禁止 Esc 关闭；原生详情弹层仍自行管理 Esc 与焦点。
 function keyboard(event){if(!dialogIcon.visible||dialog.value?.querySelector('.xtab-script-surface.is-detail[open]'))return;if(event.key==='Escape'){event.preventDefault();event.stopPropagation();return;}if(event.key==='Tab'){const nodes=[...dialog.value.querySelectorAll('button,input,select,textarea,[tabindex="0"]')].filter(el=>!el.disabled&&el.getClientRects().length);const first=nodes[0],last=nodes.at(-1);if(event.shiftKey&&(document.activeElement===first||document.activeElement===dialog.value)){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}}
 window.addEventListener('keydown',keyboard);unmounted(()=>{stopDebug();window.removeEventListener('keydown',keyboard);window.removeEventListener('resize',measure);document.body.style.overflow=bodyOverflow;clearTimeout(noticeTimer);clearTimeout(specTimer);clearTimeout(copyTimer);});
 async function addItem(item){const group=groups.value.find(group=>group.id===target.value);if(!group)throw Error('请选择添加分组');if(group.children.length>=200)throw Error('此分组最多添加 200 个图标');active.value=target.value;const {default:add}=await import('./addToDesk-DdSV-SpL.js?v=v118');add(item);}
 async function addBuiltin(item){if(busy.value)return;busy.value=true;error.value='';try{measure();const data=createBuiltin(item.id),range=layoutBounds(null,capacity.value),size=fitLayout(parseSize(selectedSizes.value[item.id]),range,capacity.value);data.size=`${size.h}x${size.w}`;data.layoutBounds=range;await addItem(data);added.value=item.name;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>added.value='',2500);}catch(e){error.value=e.message;}finally{busy.value=false;}}
 // 编辑预览读取当前本地业务副本，不使用迁移时留在桌面快照中的旧值。
 async function runPreview(){const request=++previewRequest;sourceVersion++;error.value='';try{const code=scriptSource(source.value),metadata=scriptMetadata(code),current=editor.value;
  const storage=current?await window.__XTAB_SERVICE('scriptStorage',{component:current.id,kind:'local',action:'preview',value:current.config?.scriptStorage||{}}):{};
  if(!dialogIcon.visible||mode.value!=='custom'||request!==previewRequest||current!==editor.value)return false;
  preview.value={id:crypto.randomUUID(),name:metadata.name,description:metadata.description,type:'component',component:'xtabScript',config:{sourceScript:code,debugVersion:sourceVersion,scriptData:JSON.parse(JSON.stringify(current?.config?.scriptData||{})),scriptStorage:JSON.parse(JSON.stringify(storage)),scriptEnabled:true}};
 await nextTick();return request===previewRequest;
 }catch(e){if(request===previewRequest){error.value=e.message;preview.value=null;}return false;}}
 // 范围与图标一起保存；新脚本默认运行，编辑时保留原有启停状态和网格碰撞处理。
 async function save(){if(busy.value)return;error.value='';busy.value=true;try{
  const metadata=kind.value==='script'?scriptMetadata(source.value):null,title=metadata?metadata.name:name.value.trim();if(!metadata&&(!title||title.length>20))throw Error('名称需为 1–20 个字符');measure();const range=currentBounds();
  const size=fitLayout(parseSize(editor.value?.size||(kind.value==='url'?'1x1':'2x3')),range,range.max);
  const fields=kind.value==='url'?{type:'text',name:title,url:websiteUrl(url.value),iconText:glyph.value.trim().slice(0,2)||title.slice(0,2),backgroundColor:color.value}:{type:'component',component:'xtabScript',name:title,description:metadata.description,config:{...(editor.value?.config||{scriptStorage:{},scriptEnabled:true}),sourceScript:scriptSource(source.value),scriptEnabled:editor.value?.config?.scriptEnabled!==false}};
  Object.assign(fields,{customIcon:true,layoutBounds:range});
  if(editor.value){Object.assign(editor.value,fields);const {contextClick}=await import('./homeIcon-D1cK9kkC.js?v=v118');await contextClick(`${size.h}x${size.w}`,editor.value);}else await addItem({...fields,size:`${size.h}x${size.w}`});close();
 }catch(e){error.value=e.message;}finally{busy.value=false;}}
 // 底部单行布局范围：每个方向一个双端点滑块，左右端点即最小值与最大值。
 function layoutForm(){
  const range=currentBounds(),floor=kind.value==='script'?2:1;
  const percent=(value,limit)=>limit>floor?Math.max(0,Math.min(100,(value-floor)/(limit-floor)*100)):0;
  const slider=(axis,title)=>{
   const limit=Math.max(floor,capacity.value[axis]),min=range.min[axis],max=range.max[axis];
   return h('div',{class:'xtab-dual'},[
    h('span',null,title),
    h('div',{class:'xtab-dual-track'},[
     h('span',{class:'xtab-dual-fill',style:{left:percent(min,limit)+'%',width:percent(max,limit)-percent(min,limit)+'%'}}),
     h('input',{type:'range',min:floor,max:limit,step:1,value:min,'aria-label':title+'最小值','aria-valuetext':min+' 格',onInput:event=>{measure();bounds.value=currentBounds(changeLayoutBound(currentBounds(),'min',axis,Number(event.target.value),capacity.value));}}),
     h('input',{type:'range',min:floor,max:limit,step:1,value:max,'aria-label':title+'最大值','aria-valuetext':max+' 格',onInput:event=>{measure();bounds.value=currentBounds(changeLayoutBound(currentBounds(),'max',axis,Number(event.target.value),capacity.value));}})
    ]),
    h('output',null,`${min}–${max}`)
   ]);
  };
  return h('section',{class:'xtab-layout-range','aria-label':'布局范围',title:'单位：格，最大值由当前页面决定'},[
   h('span',{class:'xtab-layout-title'},'布局范围'),...['w','h'].map((axis,index)=>slider(axis,index?'高':'宽'))
  ]);
 }
 function input(label,state,props={}){return h('label',{class:'xtab-field'},[h('span',null,label),h('input',{...props,value:state.value,onInput:event=>state.value=event.target.value})]);}
 // 简短提示词浮层跟随按钮定位，便于查看和复制开发文档地址。
 function showSpec(event){clearTimeout(specTimer);const rect=event.currentTarget.getBoundingClientRect(),width=Math.min(440,innerWidth-24);let top=rect.bottom+8,maxHeight=Math.min(420,innerHeight-top-16);if(maxHeight<220){maxHeight=Math.min(420,rect.top-24);top=Math.max(12,rect.top-maxHeight-8);}spec.value={open:true,width,maxHeight,left:Math.max(12,Math.min(rect.right-width,innerWidth-width-12)),top};}
 function hideSpec(){clearTimeout(specTimer);specTimer=setTimeout(()=>{spec.value={...spec.value,open:false};},120);}
 function keepSpec(){clearTimeout(specTimer);}
 // 只复制开发说明和在线文档地址；剪贴板不可用时退回隐藏文本框选中复制。
 async function copyPrompt(){const content=prompt();try{await navigator.clipboard.writeText(content);}catch{const area=document.createElement('textarea');area.value=content;area.setAttribute('readonly','');area.style.cssText='position:fixed;left:-9999px;top:0';document.body.append(area);area.select();const ok=document.execCommand('copy');area.remove();if(!ok){error.value='复制失败，请手动选择提示词复制';return;}}copied.value=true;clearTimeout(copyTimer);copyTimer=setTimeout(()=>{copied.value=false;},2200);}
 function groupSelect(){return h('label',{class:'xtab-group-select'},[h('span',null,'添加到'),h('select',{'aria-label':'添加到分组',value:target.value,onChange:event=>target.value=event.target.value},groups.value.map(group=>h('option',{value:group.id},group.name)))]);}
 // 目录预览与桌面共用原生组件宿主，自定义脚本仍使用独立预览。
 function searchBox(){return h('div',{class:'xtab-library-search'},[h('span',{'aria-hidden':true},'⌕'),h('input',{'aria-label':'搜索组件',placeholder:'输入并搜索',value:query.value,onInput:event=>query.value=event.target.value})]);}
 // 预览使用与桌面相同的格子比例，切换布局即可看到内容适配。
 function previewSize(value){const size=parseSize(value);const w=size.w*90-30,h=size.h*90-30;return {width:Math.min(330,w)+'px',height:Math.round(h*Math.min(1,330/w))+'px',maxWidth:'100%'};}
 function library(){return [h('nav',{class:'xtab-library-filters','aria-label':'组件分类'},['全部','效率','生活','工具','娱乐'].map(item=>h('button',{class:{active:category.value===item},'aria-pressed':category.value===item,onClick:()=>category.value=item},item))),h('div',{class:'xtab-library-caption'},[h('strong',null,'桌面组件'),h('span',null,`${filtered.value.length} 个组件`)]),h('div',{class:'xtab-widget-catalog'},filtered.value.length?filtered.value.map(item=>h('article',{class:'xtab-widget-card',key:item.id},[h('h3',null,item.name),h('p',null,item.description),h('div',{class:'xtab-builtin-preview'},[v(BuiltinWidget,{data:rows.get(item.id),preview:true,class:'xtab-preview-host',style:previewSize(selectedSizes.value[item.id])}),h('select',{'aria-label':item.name+'布局',value:selectedSizes.value[item.id],onChange:event=>selectedSizes.value[item.id]=event.target.value},['1x1','2x2','2x4','3x3'].map(size=>h('option',{value:size},size.split('x').reverse().join(' × '))))]),h('div',{class:'xtab-widget-card-footer'},[h('span',null,item.category),h('button',{class:'xtab-card-add',disabled:busy.value,'aria-label':`添加${item.name}`,onClick:()=>addBuiltin(item)},'添加')])])):[h('div',{class:'xtab-library-empty'},[h('strong',null,'没有找到相关组件'),h('p',null,'换个关键词，或在顶部添加自定义组件。')])])];}
 function customForm(){return [h('div',{class:'xtab-custom-top'},[h('div',{class:'xtab-kind-tabs',role:'group','aria-label':'自定义类型'},[['url','网址'],['script','脚本']].map(([key,label])=>h('button',{class:{active:kind.value===key},disabled:!!editor.value&&key!==kind.value,'aria-pressed':kind.value===key,onClick:()=>{kind.value=key;measure();bounds.value=currentBounds();error.value='';preview.value=null;}},label))),!editor.value?groupSelect():h('span',{class:'xtab-edit-hint'},'修改当前桌面组件')]),kind.value==='url'?input('名称',name,{placeholder:'例如：我的工作台',maxlength:20}):null,kind.value==='url'?h('div',{class:'xtab-url-form'},[input('网址',url,{placeholder:'https://example.com',type:'url'}),h('div',{class:'xtab-url-options'},[input('图标文字',glyph,{placeholder:'自动使用名称前两字',maxlength:2}),input('背景颜色',color,{type:'color'}),h('div',{class:'xtab-url-preview',style:{background:color.value}},glyph.value||name.value.slice(0,2)||'网址')]),h('p',{class:'xtab-form-note'},'添加为普通网址图标，点击后打开网页。')]):h('div',{class:'xtab-script-editor'},[h('section',{class:'xtab-code-pane'},[h('div',{class:'xtab-pane-title'},[h('strong',null,'JavaScript'),h('div',{class:'xtab-script-help'},[h('button',{type:'button',class:copied.value?'copied':'',title:'查看帮助，点击复制 AI 提示词',onMouseenter:showSpec,onMouseleave:hideSpec,onFocus:showSpec,onBlur:hideSpec,onClick:copyPrompt},copied.value?'已复制':'帮助'),debugIndicator()])]),h('textarea',{'aria-label':'组件脚本代码',spellcheck:false,value:source.value,onInput:event=>source.value=event.target.value})]),h('section',{class:'xtab-preview-pane'},[h('div',{class:'xtab-pane-title'},[h('strong',null,'组件预览'),h('button',{class:'xtab-run-preview',onClick:runPreview},'▷ 运行预览')]),h('div',{class:'xtab-preview-stage'},[preview.value?h('div',{ref:previewBox,style:previewLayout.value,class:'xtab-script-preview-resize','aria-label':'拖动右下角调整预览宽高'},[v(ScriptWidget,{ref:previewHost,key:preview.value.id,data:preview.value,preview:true,debug:!!debugSession,onDebug:debugReceiver(preview.value.id)})]):h('div',{class:'xtab-preview-placeholder'},[h('span',null,'⌘'),h('p',null,'写下想法，运行看看'),h('small',null,'仅在当前卡片中运行')])])])]),h('footer',{class:'xtab-custom-footer'},[layoutForm(),h('div',{class:'xtab-footer-actions'},[h('button',{class:'xtab-secondary',onClick:leaveCustom},'取消'),h('button',{class:'xtab-primary',disabled:busy.value,onClick:save},busy.value?'正在保存…':editor.value?'保存修改':'添加到桌面')])])];}
 // 弹窗沿用原版磨砂壁纸和紧凑工具栏，不增加独立的视觉主题。
 return ()=>dialogIcon.visible?v(Teleport,{to:'body'},[h('div',{class:'xtab-library-overlay'},[h('section',{ref:dialog,class:['xtab-library',full.value?'is-fullscreen':''],role:'dialog','aria-modal':'true','aria-label':mode.value==='library'?'添加组件':'添加自定义组件',tabindex:-1},[h('header',{class:'xtab-library-header'},[mode.value==='library'?searchBox():h('button',{class:'xtab-back',onClick:leaveCustom},'‹ 返回组件列表'),mode.value==='library'?groupSelect():h('span',{class:'xtab-custom-title'},editor.value?'编辑自定义组件':'添加自定义组件'),h('div',{class:'xtab-library-actions'},[mode.value==='library'?h('button',{class:'xtab-primary',onClick:custom},'+ 自定义组件'):null,h('button',{class:'xtab-window-tool','aria-label':full.value?'还原弹窗':'放大弹窗',onClick:()=>full.value=!full.value},full.value?'⛶':'⛶'),h('button',{class:'xtab-window-tool xtab-library-close','aria-label':'关闭添加组件',onClick:close},'×')])]),h('div',{class:['xtab-library-content',mode.value==='custom'?'xtab-custom-content':'']},mode.value==='library'?library():customForm()),error.value?h('div',{class:'xtab-library-feedback error',role:'alert'},error.value):null,added.value?h('div',{class:'xtab-library-feedback',role:'status'},`已添加「${added.value}」`):null])]),spec.value.open?h('div',{class:'xtab-prompt-popover',role:'tooltip',style:{left:spec.value.left+'px',top:spec.value.top+'px',width:spec.value.width+'px',maxHeight:spec.value.maxHeight+'px'},onMouseenter:keepSpec,onMouseleave:hideSpec},[h('p',null,prompt())]):null]):null;
}};
