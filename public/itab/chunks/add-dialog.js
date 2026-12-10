import {_ as h,_ as v,T as Teleport,s as ref,c as computed,b as watch,n as nextTick,v as unmounted} from './vendor-vue-QiEyXJYV.js?v=v1112';
import {dialogIcon} from './global-DJKr6lOz.js?v=v1112';
import {b as nav,m as active,i as grid} from './globStorageState-Ci2MglOw.js?v=v1112';
import ScriptWidget from './script-widget.js?v=v1112';
import UrlIconDialog from './url-icon-dialog.js?v=v1112';
import BuiltinWidget from './builtin-widget.js?v=v1112';
import {BUILTINS,createBuiltin} from './builtin-migration.js?v=v1112';
import {parseSize,layoutBounds,fitLayout,measureSizeLimits} from './icon-size.js?v=v1112';
import {componentSizeBounds} from './icon-size-controls.js?v=v1112';
import {scriptSource,scriptMetadata,SCRIPT_EXAMPLE,SCRIPT_AI_PROMPT,SCRIPT_DOC_URL} from './script-model.js?v=v1112';
import {createDebugSession,scriptDebugPrompt} from './script-debug.js?v=v1112';
import {attachCodeScrollbars} from './code-scrollbars.js?v=v1112';

// 只展示现有离线目录，新增在线组件必须先接入自有服务端。
const catalog=BUILTINS;

/** 组件库和上下布局脚本编辑器；普通网址交给独立弹窗。 */
export default {setup(){
 const full=ref(false),capacity=ref({w:2,h:2});
 function measure(){const limits=measureSizeLimits(grid.value),floor=kind.value==='script'?2:1;capacity.value={w:Math.max(floor,limits.w),h:Math.max(floor,limits.h)};}
 // 编辑器和右键菜单共享最小跨度，缩窄页面也不把脚本保存成一格。
 function currentBounds(value){return componentSizeBounds(value,capacity.value,kind.value==='script'?'xtabScript':'');}
 window.addEventListener('resize',measure);watch(grid,measure,{deep:true});
 const rows=new Map(catalog.map(item=>[item.id,createBuiltin(item.id)])),selectedSizes=ref(Object.fromEntries(catalog.map(item=>[item.id,item.size])));
 const groups=nav(),mode=ref('library'),kind=ref('script'),query=ref(''),category=ref('全部'),target=ref(active.value),source=ref(SCRIPT_EXAMPLE),error=ref(''),added=ref(''),preview=ref(null),editor=ref(null),busy=ref(false),dialog=ref();let previousFocus,noticeTimer,bodyOverflow='',specTimer,copyTimer;
 const spec=ref({open:false,left:0,top:0,width:420,maxHeight:420}),copied=ref(false);
 const debugStatus=ref({status:'closed'}),previewHost=ref(),previewBox=ref(),previewLayout=ref({});let debugSession=null,previewRequest=0,sourceVersion=0;
 let codeInput=null,codeScrollbars=null;
 // 编辑区挂载时创建覆盖滚动条，误关弹窗时释放，恢复后重新绑定。
 function bindCodeInput(node){if(node===codeInput)return;codeScrollbars?.destroy();codeInput=node;codeScrollbars=node?attachCodeScrollbars(node):null;}
 // AI 推送或粘贴改变内容尺寸后，等待文本落入 DOM 再更新滑块。
 watch(source,async()=>{await nextTick();codeScrollbars?.update();});
 unmounted(()=>bindCodeInput(null));
 // 误关仅隐藏编辑器；取消、保存或切换编辑目标才销毁会话。
 function stopDebug(){previewRequest++;debugSession?.stop();debugSession=null;dialogIcon.keepAlive=false;}
 // 父组件保留本实例接收本机命令，旧会话回调不能访问新草稿。
 function startDebug(){if(debugSession)return;const session=createDebugSession({onCommand:(command,signal)=>debugCommand(command,signal,session),onState:value=>{if(debugSession===session)debugStatus.value=value;}});debugSession=session;dialogIcon.keepAlive=true;session.start();}
 // 返回或取消明确结束开发，释放旧保存状态后回到组件列表。
 function leaveCustom(){stopDebug();busy.value=false;mode.value='library';preview.value=null;spec.value={...spec.value,open:false};clearTimeout(specTimer);}
 function prompt(){return debugSession?scriptDebugPrompt(debugSession,location.origin):SCRIPT_AI_PROMPT;}
 // 展示层将文档地址渲染为链接，复制始终使用原始纯文本，避免带入 HTML 标签。
 function promptContent(){const content=prompt(),index=content.indexOf(SCRIPT_DOC_URL);if(index<0)return content;return [content.slice(0,index),h('a',{href:SCRIPT_DOC_URL,target:'_blank',rel:'noopener noreferrer',onKeydown:linkKeyboard},SCRIPT_DOC_URL),content.slice(index+SCRIPT_DOC_URL.length)];}
 // 帮助旁用呼吸圆点表示等待/已连接；键盘和鼠标均可查看状态说明。
 function debugIndicator(){const connected=debugStatus.value.status==='connected',label=connected?'调试已连接':'调试等待连接';return h('span',{class:['xtab-debug-status',connected?'is-connected':''],role:'img',tabindex:0,'aria-label':label,title:label+'：'+(debugStatus.value.message||'等待 AI IDE 启动本地服务')});}
 function debugReceiver(id){return event=>{if(preview.value?.id===id)debugSession?.publish({...event,preview:id,version:preview.value.config.debugVersion});};}
 // 等待当前 UI 切换完成，再校验会话；查询与停止不弹窗，开发操作恢复原草稿。
 async function debugCommand(command,signal,session){
  await nextTick();
  const valid=()=>!signal.aborted&&debugSession===session&&mode.value==='custom';
  if(!valid())throw Error('调试会话已结束，请重新复制帮助中的会话参数');
  const params=command.params||{};
  if(command.method==='status')return {editorOpen:dialogIcon.visible,kind:kind.value,version:sourceVersion,preview:dialogIcon.visible?previewHost.value?.status?.()||null:null,error:error.value};
  if(!['editor.open','source.get','source.set','run','stop','view','resize'].includes(command.method))throw Error('不支持的调试方法');
  if(command.method!=='stop'&&!dialogIcon.visible){dialogIcon.visible=true;await nextTick();if(!valid()||!dialogIcon.visible)throw Error('调试会话已结束');}
  if(command.method==='editor.open')return {editorOpen:true};
  if(command.method==='source.get')return {code:source.value,version:sourceVersion};
  if(editor.value&&editor.value.component!=='xtabScript')throw Error('当前正在编辑网址，请打开脚本组件');
  if(command.method==='source.set'){
   if(typeof params.code!=='string')throw Error('code 必须为字符串');
   kind.value='script';source.value=params.code;measure();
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
 // 关闭按钮保留草稿和连接，立即取消预览；用户明确完成时才停止会话。
 function dismiss(){previewRequest++;dialogIcon.visible=false;preview.value=null;spec.value={...spec.value,open:false};copied.value=false;clearTimeout(specTimer);clearTimeout(copyTimer);if(previousFocus?.isConnected)previousFocus.focus();}
 // 保存完成和普通图标关闭无需保留调试连接。
 function close(){stopDebug();dismiss();}
 // 新编辑目标从独立状态开始，不继承旧会话的保存中标记。
 function reset(){full.value=false;busy.value=false;mode.value='library';query.value='';category.value='全部';target.value=active.value;error.value='';added.value='';preview.value=null;editor.value=null;}
 function custom(){measure();mode.value='custom';kind.value='script';source.value=SCRIPT_EXAMPLE;error.value='';preview.value=null;editor.value=null;previewLayout.value={};startDebug();}
 function edit(item){if(item.component==='xtabBuiltin'){close();window.dispatchEvent(new CustomEvent('xtab:builtin-config',{detail:item}));return;}if(item.component!=='xtabScript'){stopDebug();editor.value=item;mode.value='icon';return;}custom();source.value=item.config?.sourceScript||'';editor.value=item;}
 // 原会话恢复时不重置源码、目标组件和分组；显式打开其他入口则结束旧会话。
 watch(()=>dialogIcon.visible,async visible=>{if(!visible){previewRequest++;preview.value=null;spec.value={...spec.value,open:false};document.body.style.overflow=bodyOverflow;return;}bodyOverflow=document.body.style.overflow;document.body.style.overflow='hidden';previousFocus=document.activeElement;if(!debugSession||mode.value!=='custom'||dialogIcon.data){stopDebug();reset();const item=dialogIcon.data?.editCustom||dialogIcon.data?.editScript;if(item)edit(item);else if(dialogIcon.data?.mode==='icon')mode.value='icon';}dialogIcon.data=null;await nextTick();dialog.value?.focus();},{immediate:true});
 // 编辑器禁止 Esc 关闭；原生详情弹层仍自行管理 Esc 与焦点。
 function keyboard(event){if(mode.value==='icon'||!dialogIcon.visible||dialog.value?.querySelector('.xtab-script-surface.is-detail[open]'))return;if(event.key==='Escape'){event.preventDefault();event.stopPropagation();return;}if(event.key==='Tab'){const nodes=[...dialog.value.querySelectorAll('button,input,select,textarea,[tabindex="0"]'),...document.querySelectorAll('.xtab-prompt-popover button,.xtab-prompt-popover a')].filter(el=>!el.disabled&&el.getClientRects().length);const first=nodes[0],last=nodes.at(-1);if(event.shiftKey&&(document.activeElement===first||document.activeElement===dialog.value)){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}}
 window.addEventListener('keydown',keyboard);unmounted(()=>{stopDebug();window.removeEventListener('keydown',keyboard);window.removeEventListener('resize',measure);document.body.style.overflow=bodyOverflow;clearTimeout(noticeTimer);clearTimeout(specTimer);clearTimeout(copyTimer);});
 // 异步加载完成后确认编辑会话仍有效，再向开始保存时选择的分组添加。
 async function addItem(item,isCurrent=()=>true){const group=groups.value.find(group=>group.id===target.value);if(!group)throw Error('请选择添加分组');if(group.children.length>=200)throw Error('此分组最多添加 200 个图标');const {default:add}=await import('./addToDesk-DdSV-SpL.js?v=v1112');if(!isCurrent())return;active.value=group.id;add(item);}
 async function addBuiltin(item){if(busy.value)return;busy.value=true;error.value='';try{measure();const data=createBuiltin(item.id),range=layoutBounds(null,capacity.value),size=fitLayout(parseSize(selectedSizes.value[item.id]),range,capacity.value);data.size=`${size.h}x${size.w}`;data.layoutBounds=range;await addItem(data);added.value=item.name;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>added.value='',2500);}catch(e){error.value=e.message;}finally{busy.value=false;}}
 // 编辑预览读取当前本地业务副本，不使用迁移时留在桌面快照中的旧值。
 async function runPreview(){const request=++previewRequest;sourceVersion++;error.value='';try{const code=scriptSource(source.value),metadata=scriptMetadata(code),current=editor.value;
  const storage=current?await window.__XTAB_SERVICE('scriptStorage',{component:current.id,kind:'local',action:'preview',value:current.config?.scriptStorage||{}}):{};
  if(!dialogIcon.visible||mode.value!=='custom'||request!==previewRequest||current!==editor.value)return false;
  preview.value={id:crypto.randomUUID(),name:metadata.name,description:metadata.description,type:'component',component:'xtabScript',config:{sourceScript:code,debugVersion:sourceVersion,scriptData:JSON.parse(JSON.stringify(current?.config?.scriptData||{})),scriptStorage:JSON.parse(JSON.stringify(storage)),scriptEnabled:true}};
 await nextTick();return request===previewRequest;
 }catch(e){if(request===previewRequest){error.value=e.message;preview.value=null;}return false;}}
 // 尺寸由桌面控制，新增脚本采用默认尺寸；不再保存自定义布局范围。
 // 保存绑定开始时的组件与会话；异步完成不能修改或关闭后来打开的编辑器。
 async function save(){if(busy.value)return;const session=debugSession,current=editor.value,isCurrent=()=>debugSession===session;error.value='';busy.value=true;try{
  const metadata=scriptMetadata(source.value);measure();const range=currentBounds(),size=fitLayout(parseSize(current?.size||'2x3'),range,range.max);
  const fields={type:'component',component:'xtabScript',name:metadata.name,description:metadata.description,customIcon:true,config:{...(current?.config||{scriptStorage:{},scriptEnabled:true}),sourceScript:scriptSource(source.value),scriptEnabled:current?.config?.scriptEnabled!==false}};
  if(current){const {contextClick}=await import('./homeIcon-D1cK9kkC.js?v=v1112');if(!isCurrent())return;Object.assign(current,fields);delete current.layoutBounds;await contextClick(size.h+'x'+size.w,current);}else await addItem({...fields,size:size.h+'x'+size.w},isCurrent);if(isCurrent()){busy.value=false;close();}
 }catch(e){if(isCurrent())error.value=e.message;}finally{if(isCurrent())busy.value=false;}}
 // 简短提示词浮层跟随按钮定位，便于查看和复制开发文档地址。
 function showSpec(event){clearTimeout(specTimer);const rect=event.currentTarget.getBoundingClientRect(),width=Math.min(440,innerWidth-24);let top=rect.bottom+8,maxHeight=Math.min(420,innerHeight-top-16);if(maxHeight<220){maxHeight=Math.min(420,rect.top-24);top=Math.max(12,rect.top-maxHeight-8);}spec.value={open:true,width,maxHeight,left:Math.max(12,Math.min(rect.right-width,innerWidth-width-12)),top};}
 // 点击或键盘进入帮助时直接访问复制按钮，避免浮层在 Tab 移动途中关闭。
 async function focusSpec(event){showSpec(event);await nextTick();document.querySelector('.xtab-prompt-copy')?.focus();}
 function helpKeyboard(event){if(event.key==='Tab'&&!event.shiftKey&&spec.value.open){event.preventDefault();event.stopPropagation();void focusSpec(event);}}
 // 复制后继续进入编辑区，反向回到帮助，避免外置浮层提前触发焦点循环。
 function copyKeyboard(event){if(event.key!=='Tab')return;event.preventDefault();event.stopPropagation();document.querySelector(event.shiftKey?'.xtab-script-help button':'.xtab-prompt-popover a')?.focus();}
 // 文档链接前接复制按钮、后接编辑器状态，保持完整键盘导航。
 function linkKeyboard(event){if(event.key!=='Tab')return;event.preventDefault();event.stopPropagation();document.querySelector(event.shiftKey?'.xtab-prompt-copy':'.xtab-debug-status')?.focus();}
 function hideSpec(){clearTimeout(specTimer);specTimer=setTimeout(()=>{if(document.activeElement?.closest?.('.xtab-prompt-popover'))return;spec.value={...spec.value,open:false};},250);}
 function keepSpec(){clearTimeout(specTimer);}
 // 只复制开发说明和在线文档地址；剪贴板不可用时退回隐藏文本框选中复制。
 async function copyPrompt(){const content=prompt();try{await navigator.clipboard.writeText(content);}catch{const area=document.createElement('textarea');area.value=content;area.setAttribute('readonly','');area.style.cssText='position:fixed;left:-9999px;top:0';document.body.append(area);area.select();const ok=document.execCommand('copy');area.remove();if(!ok){error.value='复制失败，请手动选择提示词复制';return;}}copied.value=true;clearTimeout(copyTimer);copyTimer=setTimeout(()=>{copied.value=false;},2200);}
 function groupSelect(){return h('label',{class:'xtab-group-select'},[h('span',null,'添加到'),h('select',{'aria-label':'添加到分组',value:target.value,onChange:event=>target.value=event.target.value},groups.value.map(group=>h('option',{value:group.id},group.name)))]);}
 // 目录预览与桌面共用原生组件宿主，自定义脚本仍使用独立预览。
 function searchBox(){return h('div',{class:'xtab-library-search'},[h('span',{'aria-hidden':true},'⌕'),h('input',{'aria-label':'搜索组件',placeholder:'输入并搜索',value:query.value,onInput:event=>query.value=event.target.value})]);}
 // 预览使用与桌面相同的格子比例，切换布局即可看到内容适配。
 function previewSize(value){const size=parseSize(value);const w=size.w*90-30,h=size.h*90-30;return {width:Math.min(330,w)+'px',height:Math.round(h*Math.min(1,330/w))+'px',maxWidth:'100%'};}
 function library(){return [h('nav',{class:'xtab-library-filters','aria-label':'组件分类'},['全部','效率','生活','工具','娱乐'].map(item=>h('button',{class:{active:category.value===item},'aria-pressed':category.value===item,onClick:()=>category.value=item},item))),h('div',{class:'xtab-library-caption'},[h('strong',null,'桌面组件'),h('span',null,`${filtered.value.length} 个组件`)]),h('div',{class:'xtab-widget-catalog'},filtered.value.length?filtered.value.map(item=>h('article',{class:'xtab-widget-card',key:item.id},[h('h3',null,item.name),h('p',null,item.description),h('div',{class:'xtab-builtin-preview'},[v(BuiltinWidget,{data:rows.get(item.id),preview:true,class:'xtab-preview-host',style:previewSize(selectedSizes.value[item.id])}),h('select',{'aria-label':item.name+'布局',value:selectedSizes.value[item.id],onChange:event=>selectedSizes.value[item.id]=event.target.value},['1x1','2x2','2x4','3x3'].map(size=>h('option',{value:size},size.split('x').reverse().join(' × '))))]),h('div',{class:'xtab-widget-card-footer'},[h('span',null,item.category),h('button',{class:'xtab-card-add',disabled:busy.value,'aria-label':`添加${item.name}`,onClick:()=>addBuiltin(item)},'添加')])])):[h('div',{class:'xtab-library-empty'},[h('strong',null,'没有找到相关组件'),h('p',null,'换个关键词，或在顶部添加自定义组件。')])])];}
 // 上方预览、下方深色编辑器，预览容器仍可自由拖动验证不同尺寸。
 function customForm(){return [h('div',{class:'xtab-script-editor'},[
  h('section',{class:'xtab-preview-pane'},[
   h('div',{class:'xtab-pane-title'},[h('strong',null,'组件预览'),h('button',{class:'xtab-run-preview',onClick:runPreview},'▷ 运行预览')]),
   h('div',{class:'xtab-preview-stage'},[preview.value?h('div',{ref:previewBox,style:previewLayout.value,class:'xtab-script-preview-resize','aria-label':'拖动右下角调整预览宽高'},[v(ScriptWidget,{ref:previewHost,key:preview.value.id,data:preview.value,preview:true,debug:!!debugSession,onDebug:debugReceiver(preview.value.id)})]):h('div',{class:'xtab-preview-placeholder'},[h('span',{'aria-hidden':true},'⌘'),h('p',null,'运行脚本，查看组件效果'),h('small',null,'支持拖动调整预览大小')])])
  ]),
  h('section',{class:'xtab-code-pane'},[
   h('div',{class:'xtab-pane-title'},[h('strong',null,'JavaScript'),h('div',{class:'xtab-script-help'},[h('button',{type:'button',title:'查看自定义组件帮助','aria-expanded':spec.value.open,'aria-controls':'xtab-script-help-content',onMouseenter:showSpec,onMouseleave:hideSpec,onFocus:showSpec,onBlur:hideSpec,onClick:focusSpec,onKeydown:helpKeyboard},'帮助'),debugIndicator()])]),
   h('div',{class:'xtab-code-editor',title:'拖动右下角调整代码输入区高度'},[h('div',{class:'xtab-code-gutter','aria-hidden':'true'},[h('pre',null,source.value.split('\n').map((_,index)=>index+1).join('\n'))]),h('textarea',{ref:bindCodeInput,id:'xtab-script-code','aria-label':'组件脚本代码',spellcheck:false,autocapitalize:'off',autocomplete:'off',wrap:'off',value:source.value,onInput:event=>source.value=event.target.value,onKeydown:event=>{if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();void runPreview();}}})])
  ])
 ]),h('footer',{class:'xtab-custom-footer'},[!editor.value?groupSelect():null,h('div',{class:'xtab-footer-actions'},[h('button',{class:'xtab-secondary',onClick:leaveCustom},'取消'),h('button',{class:'xtab-primary',disabled:busy.value,onClick:save},busy.value?'正在保存…':editor.value?'保存修改':'添加到桌面')])])];}
 // 弹窗沿用原版磨砂壁纸和紧凑工具栏，不增加独立的视觉主题。
 return ()=>dialogIcon.visible?(mode.value==='icon'?v(UrlIconDialog,{item:editor.value,onClose:close}):v(Teleport,{to:'body'},[h('div',{class:'xtab-library-overlay'},[h('section',{ref:dialog,class:['xtab-library',mode.value==='custom'?'xtab-script-dialog':'',full.value?'is-fullscreen':''],role:'dialog','aria-modal':'true','aria-label':mode.value==='library'?'添加组件':'添加自定义组件',tabindex:-1},[h('header',{class:'xtab-library-header'},[mode.value==='library'?searchBox():h('button',{class:'xtab-back',onClick:leaveCustom},'‹ 返回组件列表'),mode.value==='library'?groupSelect():h('span',{class:'xtab-custom-title'},editor.value?'编辑自定义组件':'添加自定义组件'),h('div',{class:'xtab-library-actions'},[mode.value==='library'?h('button',{class:'xtab-primary',onClick:custom},'+ 自定义组件'):null,h('button',{class:'xtab-window-tool','aria-label':full.value?'还原弹窗':'放大弹窗',onClick:()=>full.value=!full.value},full.value?'⛶':'⛶'),h('button',{class:'xtab-window-tool xtab-library-close','aria-label':'关闭添加组件',onClick:dismiss},'×')])]),h('div',{class:['xtab-library-content',mode.value==='custom'?'xtab-custom-content':'']},mode.value==='library'?library():customForm()),error.value?h('div',{class:'xtab-library-feedback error',role:'alert'},error.value):null,added.value?h('div',{class:'xtab-library-feedback',role:'status'},`已添加「${added.value}」`):null])]),spec.value.open?h('div',{id:'xtab-script-help-content',class:'xtab-prompt-popover',role:'region','aria-label':'自定义组件帮助',style:{left:spec.value.left+'px',top:spec.value.top+'px',width:spec.value.width+'px',maxHeight:spec.value.maxHeight+'px'},onMouseenter:keepSpec,onMouseleave:hideSpec,onFocusin:keepSpec,onFocusout:hideSpec},[h('div',{class:'xtab-prompt-heading'},[h('span',null,'将这段内容复制给 AI，让 AI 帮助开发。'),h('button',{type:'button',class:'xtab-prompt-copy',title:copied.value?'已复制':'复制 AI 提示词','aria-label':copied.value?'已复制':'复制 AI 提示词',onClick:copyPrompt,onKeydown:copyKeyboard},[h('svg',{viewBox:'0 0 24 24',width:16,height:16,fill:'none',stroke:'currentColor','stroke-width':1.7,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},copied.value?[h('path',{d:'m5 12 4 4L19 6'})]:[h('rect',{x:8,y:8,width:12,height:12,rx:2}),h('path',{d:'M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3'})])])]),h('p',null,promptContent())]):null])):null;
}};
