// 迁入原版框选与批量操作；通过快照回调保存，并在卸载时释放监听。
import { watch } from 'vue';
import {selectInRect,collectUrls,canMergeSelection,mergeItems,removeItems,restoreItems} from '../../native/desktop-selection-model.js';

/** 桌面框选独立于拖动排序；仅从当前分组空白区域开始，组件 iframe 期间透传。 */
export function installDesktopSelection(options){
 const nav=options.nav,activeId=options.active; const disposers=[]; function listen(target,type,handler,options){target.addEventListener(type,handler,options);disposers.push(()=>target.removeEventListener(type,handler,options));}let selected=new Set(),gesture=null,drag=null,menu=null,dialog=null,undo=null,toast=null,toastTimer=0,raf=0,suppressClick=false;
 const layer=document.createElement('div');layer.className='xtab-selection-layer';layer.setAttribute('aria-hidden','true');document.body.append(layer); const desktopStyle=getComputedStyle(document.querySelector('.own-desktop')); layer.style.setProperty('--icon-radius',desktopStyle.getPropertyValue('--icon-radius'));
 const group=()=>nav.value.find(item=>String(item.id)===String(activeId.value));
 const chosen=()=>group()?.children.filter(item=>selected.has(item.id))||[];
 function currentGrid(){return [...document.querySelectorAll('.icon-grid-scroll')].find(el=>el.id==='app-grid_'+activeId.value);}
 function boxes(){const root=currentGrid();if(!root)return [];const area=root.getBoundingClientRect();return [...root.querySelectorAll('.app-grid>.app-item:not(.drag-cloned,.drag-placeholder,.app-item-add-tail)')].filter(el=>el.dataset.draggable!=='false').map(el=>{const r=el.getBoundingClientRect();return {id:el.dataset.dragid,left:Math.max(r.left,area.left),top:Math.max(r.top,area.top),right:Math.min(r.right,area.right),bottom:Math.min(r.bottom,area.bottom)};}).filter(r=>r.right>r.left&&r.bottom>r.top);}
 function rectangle(className,r){const el=document.createElement('div');el.className=className;Object.assign(el.style,{left:r.left+'px',top:r.top+'px',width:(r.right-r.left)+'px',height:(r.bottom-r.top)+'px'});return el;}
 function paint(){
  layer.replaceChildren();for(const rect of gesture?.boxes||boxes())if(selected.has(rect.id))layer.append(rectangle('xtab-selection-outline',rect));
  if(gesture?.started){const {start,end}=gesture;layer.append(rectangle('xtab-selection-box',{left:Math.min(start.x,end.x),top:Math.min(start.y,end.y),right:Math.max(start.x,end.x),bottom:Math.max(start.y,end.y)}));}
  // 松手后 transform 仍会过渡，按实际动画逐帧跟踪，避免选中框停在中间帧留下空框。
  if(selected.size&&[...(currentGrid()?.querySelectorAll('.app-grid>.app-item')||[])].some(el=>selected.has(el.dataset.dragid)&&el.getAnimations().some(animation=>'transitionProperty' in animation&&(animation.playState==='running'||animation.pending))))schedulePaint();
 }
 function schedulePaint(){if(!raf)raf=requestAnimationFrame(()=>{raf=0;paint();});}
 function closeMenu(){menu?.remove();menu=null;}
 function clear(){selected.clear();closeMenu();paint();}
 function stop(){if(gesture?.root.hasPointerCapture(gesture.id))gesture.root.releasePointerCapture(gesture.id);gesture=null;document.body.classList.remove('xtab-selecting');paint();}
 /** 读取当前选择，供桌面拖拽入口判断该项是否属于已选组。 */
 function isSelected(id){return selected.has(String(id));}
 function selectedIds(){return [...selected];}
 /** 网格拖动按格吸附；自由布局按整组外框限制位移，保证所有选中项都留在画布内。 */
 function constrainGroup(current,dx,dy){
  if(current.mode==='dense'){
   const grid=options.context?.grid?.()||{cell:80,gap:8,rowGap:8};
   const stepX=grid.cell+grid.gap,stepY=grid.cell+grid.rowGap;
   current.cols=Math.round(dx/stepX);current.rows=Math.round(dy/stepY);
   return {x:current.cols*stepX,y:current.rows*stepY};
  }
  const canvas=current.info[0]?.canvas;
  if(canvas){
   const minX=Math.min(...current.info.map(item=>item.point?.x||0)),maxX=Math.max(...current.info.map(item=>(item.point?.x||0)+(item.size?.width||0)));
   const minY=Math.min(...current.info.map(item=>item.point?.y||0)),maxY=Math.max(...current.info.map(item=>(item.point?.y||0)+(item.size?.height||0)));
   dx=Math.max(-minX,Math.min(dx,Math.max(0,canvas.width-maxX)));
   dy=Math.max(-minY,Math.min(dy,Math.max(0,canvas.height-maxY)));
  }
  current.cols=0;current.rows=0;
  return {x:Math.round(dx),y:Math.round(dy)};
 }
 /** 从已选中的图标开始整组拖动；只拦截多选项，单选仍交给原拖拽引擎。 */
 function startGroupDrag(event,root){
  const ids=chosen().map(item=>String(item.id)).filter(id=>[...root.querySelectorAll('.app-item')].some(el=>el.dataset.dragid===id&&el.dataset.draggable!=='false'));
  if(ids.length<2||!options.context||!options.dropGroup)return false;
  const mode=options.context.mode();
  const info=ids.map(id=>({id,el:[...root.querySelectorAll('.app-item')].find(el=>el.dataset.dragid===id),...(options.context.item(id)||{})})).filter(item=>item.el&&item.point&&item.size&&(mode!=='dense'||item.cell));
  if(info.length<2)return false;
  const scroll=root.closest('.icon-grid-scroll')||root;
  drag={pointer:event.pointerId,root,scroll,mode,info,startX:event.clientX,startY:event.clientY,scrollTop:scroll.scrollTop,cols:0,rows:0,dx:0,dy:0,moved:false};
  event.preventDefault();event.stopImmediatePropagation();
  return true;
 }
 function moveGroup(event){
  if(!drag||event.pointerId!==drag.pointer)return;
  event.preventDefault();
  const dx=event.clientX-drag.startX,dy=event.clientY-drag.startY+drag.scroll.scrollTop-drag.scrollTop;
  if(!drag.moved&&Math.hypot(dx,dy)<4)return;
  if(!drag.moved){
   drag.moved=true;
   // 越过阈值才捕获指针，保证单击已选图标仍可正常打开。
   drag.root.setPointerCapture(drag.pointer);
   document.body.classList.add('xtab-multi-dragging');
   for(const item of drag.info)item.el.classList.add('is-multi-dragging');
  }
  const offset=constrainGroup(drag,dx,dy);drag.dx=offset.x;drag.dy=offset.y;
  for(const item of drag.info){item.el.style.setProperty('--multi-drag-x',drag.dx+'px');item.el.style.setProperty('--multi-drag-y',drag.dy+'px');}
  // 选中轮廓与整组预览使用同一帧的实际位置。
  schedulePaint();
 }
 /** 取消整组拖动时只清理预览，不提交任何位置。 */
 function cancelGroup(){
  if(!drag)return;
  const current=drag;drag=undefined;
  if(current.root.hasPointerCapture(current.pointer))current.root.releasePointerCapture(current.pointer);
  document.body.classList.remove('xtab-multi-dragging');
  // 保持禁用过渡，先统一清零并结算预览；否则新落点会叠加旧 transform，再动画回弹。
  for(const item of current.info){item.el.style.removeProperty('--multi-drag-x');item.el.style.removeProperty('--multi-drag-y');}
  for(const item of current.info)item.el.getBoundingClientRect();
  for(const item of current.info)item.el.classList.remove('is-multi-dragging');
  schedulePaint();
 }
 function endGroup(event){
  if(!drag||event.pointerId!==drag.pointer)return;
  const current=drag;cancelGroup();
  suppressClick=current.moved;if(suppressClick)setTimeout(()=>{suppressClick=false;},0);
  if(!current.moved)return;
  if(current.mode==='dense'){
   const targets=new Map(current.info.map(item=>[item.id,{x:item.cell.x+current.cols,y:item.cell.y+current.rows}]));
   options.dropGroup({mode:'dense',groupId:String(activeId.value),targets});
  }else{
   const moves=current.info.map(item=>({id:item.id,point:{x:item.point.x+current.dx,y:item.point.y+current.dy},canvas:item.canvas,size:item.size}));
   options.dropGroup({mode:'sparse',groupId:String(activeId.value),moves});
  }
  // Vue 在微任务中更新落点，选中轮廓等下一帧再按新 DOM 位置重画。
  schedulePaint();
 }
 function pointerDown(event){
  if(event.button!==0||event.pointerType==='touch')return;
  if(event.target.closest('.xtab-selection-menu,.xtab-selection-confirm,.xtab-selection-toast'))return;
  if(dialog)return;
  closeMenu();const root=currentGrid();
  if(!root?.contains(event.target)){if(selected.size)clear();return;}
  const item=event.target.closest('.app-item[data-dragid]');
  if(item){
   // 已选项保留选择：单选交给原拖拽引擎，多选由本模块整组拖动。
   if(isSelected(item.dataset.dragid)&&!event.target.closest('button,input,textarea,a,[contenteditable]')){
    if(selected.size>1)startGroupDrag(event,root);
    return;
   }
   if(selected.size)clear();return;
  }
  if(event.target.closest('button,input,textarea,a,[contenteditable]')){if(selected.size)clear();return;}
  if(document.body.classList.contains('grid-dragging'))return;
  const previous=event.ctrlKey||event.metaKey||event.shiftKey?[...selected]:[];
  if(!previous.length)selected.clear();
  gesture={id:event.pointerId,root,start:{x:event.clientX,y:event.clientY},end:{x:event.clientX,y:event.clientY},previous,boxes:boxes(),started:false};
  root.setPointerCapture(event.pointerId);event.preventDefault();event.stopPropagation();paint();
 }
 function pointerMove(event){
  if(drag){moveGroup(event);return;}
  if(!gesture||event.pointerId!==gesture.id)return;
  const area=gesture.root.getBoundingClientRect();gesture.end={x:Math.max(area.left,Math.min(area.right,event.clientX)),y:Math.max(area.top,Math.min(Math.min(innerHeight,area.bottom),event.clientY))};
  if(!gesture.started&&Math.hypot(gesture.end.x-gesture.start.x,gesture.end.y-gesture.start.y)<4)return;
  gesture.started=true;document.body.classList.add('xtab-selecting');selected=new Set(selectInRect(gesture.boxes,gesture.start,gesture.end,gesture.previous));schedulePaint();event.preventDefault();
 }
 function pointerUp(event){if(drag){endGroup(event);return;}if(!gesture||event.pointerId!==gesture.id)return;suppressClick=gesture.started;stop();if(suppressClick)setTimeout(()=>{suppressClick=false;},0);}
 /** 提示 3 秒后自动关闭；撤销、手动关闭或换成新提示都先清掉旧计时器。 */
 function dismissToast(){clearTimeout(toastTimer);toastTimer=0;toast?.remove();toast=null;}
 function notice(text,action){
  dismissToast();toast=document.createElement('div');toast.className='xtab-selection-toast';toast.style.fontFamily=desktopStyle.fontFamily;toast.setAttribute('role','status');const label=document.createElement('span');label.textContent=text;toast.append(label);
  if(action){const button=document.createElement('button');button.textContent='撤销';button.onclick=()=>{action();dismissToast();};toast.append(button);}
  const close=document.createElement('button');close.textContent='×';close.setAttribute('aria-label','关闭提示');close.onclick=dismissToast;toast.append(close);document.body.append(toast);
  toastTimer=setTimeout(dismissToast,3000);
 }
 function save(target,items){options.save(target.id,items);clear();}
 function confirmDelete(){
  closeMenu();const target=group(),ids=chosen().map(item=>item.id);if(!target||!ids.length)return;
  const focus=document.activeElement;dialog=document.createElement('div');dialog.className='xtab-selection-confirm';dialog.style.fontFamily=desktopStyle.fontFamily;
  const panel=document.createElement('section');panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','删除所选图标');
  const title=document.createElement('h3');title.textContent='删除所选图标？';const text=document.createElement('p');text.textContent=`将删除选中的 ${ids.length} 项，文件夹内的图标也会一并移除。删除后可在下方提示中撤销。`;
  const actions=document.createElement('div'),cancel=document.createElement('button'),remove=document.createElement('button');cancel.textContent='取消';remove.textContent='全部删除';remove.className='danger';
  const close=()=>{dialog?.remove();dialog=null;if(focus?.isConnected)focus.focus?.();};cancel.onclick=close;
  remove.onclick=()=>{const result=removeItems(target.children,ids);undo={groupId:target.id,removed:result.removed};save(target,result.items);close();notice(`已删除 ${result.removed.length} 项`,()=>{const target=nav.value.find(item=>item.id===undo?.groupId);if(target)save(target,restoreItems(target.children,undo.removed));undo=null;});};
  dialog.onkeydown=event=>{if(event.key==='Escape'){event.stopPropagation();close();}if(event.key==='Tab'){event.preventDefault();(document.activeElement===cancel?remove:cancel).focus();}};
  actions.append(cancel,remove);panel.append(title,text,actions);dialog.append(panel);document.body.append(dialog);cancel.focus();
 }
 function showMenu(event){
  if(!selected.size||dialog)return;const root=currentGrid(),item=event.target.closest('[data-dragid]');
  if(!root?.contains(event.target)||(item&&!selected.has(item.dataset.dragid))){clear();return;}
  event.preventDefault();event.stopImmediatePropagation();closeMenu();
  const items=chosen();if(!items.length){clear();return;}menu=document.createElement('div');menu.className='xtab-selection-menu';menu.style.fontFamily=desktopStyle.fontFamily;menu.setAttribute('role','menu');menu.setAttribute('aria-label','所选图标批量操作');
  const heading=document.createElement('div');heading.className='xtab-selection-count';heading.textContent=`已选择 ${items.length} 项`;menu.append(heading);
  function entry(label,icon,action,disabled=false,hint=''){
   const button=document.createElement('button');button.type='button';button.setAttribute('role','menuitem');button.disabled=disabled;button.title=hint;
   const symbol=document.createElement('span');symbol.textContent=icon;symbol.setAttribute('aria-hidden','true');const text=document.createElement('span');text.textContent=label;button.append(symbol,text);
   button.onclick=()=>{closeMenu();action();};menu.append(button);
  }
  const urls=collectUrls(items);entry('打开全部','↗',()=>{for(const url of urls){if(window.chrome?.tabs?.create)void window.chrome.tabs.create({url,active:false});else window.open(url,'_blank','noopener,noreferrer');}notice(`已请求打开 ${urls.length} 个网址`);},!urls.length,'仅打开选中的网址及文件夹内网址');
  entry('合并到文件夹','▣',()=>{const target=group(),items=mergeItems(target.children,[...selected],crypto.randomUUID());if(items){save(target,items);notice('已合并到文件夹');}},!canMergeSelection(items),'请选择至少两个图标、组件或文件夹');
  entry('全部删除','×',confirmDelete);entry('取消选择','−',clear);
  document.body.append(menu);const rect=menu.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(event.clientX,innerWidth-rect.width-8))+'px';menu.style.top=Math.max(8,Math.min(event.clientY,innerHeight-rect.height-8))+'px';
  menu.querySelector('button:not(:disabled)')?.focus();
  menu.onkeydown=event=>{if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;event.preventDefault();const buttons=[...menu.querySelectorAll('button:not(:disabled)')],index=buttons.indexOf(document.activeElement);buttons[event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();};
 }
 listen(document,'pointerdown',pointerDown,true);listen(document,'pointermove',pointerMove,true);listen(document,'pointerup',pointerUp,true);listen(document,'pointercancel',event=>{cancelGroup();stop();},true);
 listen(document,'click',event=>{if(suppressClick){event.preventDefault();event.stopImmediatePropagation();}},true);
 listen(document,'contextmenu',showMenu,true);
 listen(document,'keydown',event=>{if(event.key==='Escape'&&!dialog){cancelGroup();stop();clear();}},true);
 listen(window,'blur',()=>{cancelGroup();stop();});listen(window,'resize',schedulePaint);listen(document,'scroll',()=>{if(gesture)gesture.boxes=boxes();schedulePaint();},true);
 disposers.push(watch(activeId,()=>{cancelGroup();stop();clear();}),watch(()=>group()?.children.map(item=>item.id).join('|'),()=>{selected=new Set(chosen().map(item=>item.id));schedulePaint();}));
 /** 保留函数式卸载入口，同时暴露选择状态供桌面拖拽读取。 */
 const api=()=>{cancelGroup();stop();closeMenu();dismissToast();dialog?.remove();layer.remove();cancelAnimationFrame(raf);for(const dispose of disposers)dispose();};
 api.isSelected=isSelected;api.selectedIds=selectedIds;api.clear=clear;
 return api;
}
