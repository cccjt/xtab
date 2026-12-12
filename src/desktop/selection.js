// 迁入原版框选与批量操作；通过快照回调保存，并在卸载时释放监听。
import { watch } from 'vue';
import {selectInRect,collectUrls,canMergeSelection,mergeItems,removeItems,restoreItems} from '../../native/desktop-selection-model.js';

/** 桌面框选独立于拖动排序；仅从当前分组空白区域开始，组件 iframe 期间透传。 */
export function installDesktopSelection(options){
 const nav=options.nav,activeId=options.active; const disposers=[]; function listen(target,type,handler,options){target.addEventListener(type,handler,options);disposers.push(()=>target.removeEventListener(type,handler,options));}let selected=new Set(),gesture=null,menu=null,dialog=null,undo=null,toast=null,toastTimer=0,raf=0,suppressClick=false;
 const layer=document.createElement('div');layer.className='xtab-selection-layer';layer.setAttribute('aria-hidden','true');document.body.append(layer); const desktopStyle=getComputedStyle(document.querySelector('.own-desktop')); layer.style.setProperty('--icon-radius',desktopStyle.getPropertyValue('--icon-radius'));
 const group=()=>nav.value.find(item=>String(item.id)===String(activeId.value));
 const chosen=()=>group()?.children.filter(item=>selected.has(item.id))||[];
 function currentGrid(){return [...document.querySelectorAll('.icon-grid-scroll')].find(el=>el.id==='app-grid_'+activeId.value);}
 function boxes(){const root=currentGrid();if(!root)return [];const area=root.getBoundingClientRect();return [...root.querySelectorAll('.app-grid>.app-item:not(.drag-cloned,.drag-placeholder,.app-item-add-tail)')].filter(el=>el.dataset.draggable!=='false').map(el=>{const r=el.getBoundingClientRect();return {id:el.dataset.dragid,left:Math.max(r.left,area.left),top:Math.max(r.top,area.top),right:Math.min(r.right,area.right),bottom:Math.min(r.bottom,area.bottom)};}).filter(r=>r.right>r.left&&r.bottom>r.top);}
 function rectangle(className,r){const el=document.createElement('div');el.className=className;Object.assign(el.style,{left:r.left+'px',top:r.top+'px',width:(r.right-r.left)+'px',height:(r.bottom-r.top)+'px'});return el;}
 function paint(){
  layer.replaceChildren();for(const rect of gesture?.boxes||boxes())if(selected.has(rect.id))layer.append(rectangle('xtab-selection-outline',rect));
  if(gesture?.started){const {start,end}=gesture;layer.append(rectangle('xtab-selection-box',{left:Math.min(start.x,end.x),top:Math.min(start.y,end.y),right:Math.max(start.x,end.x),bottom:Math.max(start.y,end.y)}));}
 }
 function schedulePaint(){if(!raf)raf=requestAnimationFrame(()=>{raf=0;paint();});}
 function closeMenu(){menu?.remove();menu=null;}
 function clear(){selected.clear();closeMenu();paint();}
 function stop(){if(gesture?.root.hasPointerCapture(gesture.id))gesture.root.releasePointerCapture(gesture.id);gesture=null;document.body.classList.remove('xtab-selecting');paint();}
 function pointerDown(event){
  if(event.button!==0||event.pointerType==='touch')return;
  if(event.target.closest('.xtab-selection-menu,.xtab-selection-confirm,.xtab-selection-toast'))return;
  if(dialog)return;
  closeMenu();const root=currentGrid();
  if(!root?.contains(event.target)||event.target.closest('.app-item,button,input,textarea,a,[contenteditable]')){if(selected.size)clear();return;}
  if(document.body.classList.contains('grid-dragging'))return;
  const previous=event.ctrlKey||event.metaKey||event.shiftKey?[...selected]:[];
  if(!previous.length)selected.clear();
  gesture={id:event.pointerId,root,start:{x:event.clientX,y:event.clientY},end:{x:event.clientX,y:event.clientY},previous,boxes:boxes(),started:false};
  root.setPointerCapture(event.pointerId);event.preventDefault();event.stopPropagation();paint();
 }
 function pointerMove(event){
  if(!gesture||event.pointerId!==gesture.id)return;
  const area=gesture.root.getBoundingClientRect();gesture.end={x:Math.max(area.left,Math.min(area.right,event.clientX)),y:Math.max(area.top,Math.min(Math.min(innerHeight,area.bottom),event.clientY))};
  if(!gesture.started&&Math.hypot(gesture.end.x-gesture.start.x,gesture.end.y-gesture.start.y)<4)return;
  gesture.started=true;document.body.classList.add('xtab-selecting');selected=new Set(selectInRect(gesture.boxes,gesture.start,gesture.end,gesture.previous));schedulePaint();event.preventDefault();
 }
 function pointerUp(event){if(!gesture||event.pointerId!==gesture.id)return;suppressClick=gesture.started;stop();if(suppressClick)setTimeout(()=>{suppressClick=false;},0);}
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
 listen(document,'pointerdown',pointerDown,true);listen(document,'pointermove',pointerMove,true);listen(document,'pointerup',pointerUp,true);listen(document,'pointercancel',stop,true);
 listen(document,'click',event=>{if(suppressClick){event.preventDefault();event.stopImmediatePropagation();}},true);
 listen(document,'contextmenu',showMenu,true);
 listen(document,'keydown',event=>{if(event.key==='Escape'&&!dialog){stop();clear();}},true);
 listen(window,'blur',stop);listen(window,'resize',schedulePaint);listen(document,'scroll',()=>{if(gesture)gesture.boxes=boxes();schedulePaint();},true);
 disposers.push(watch(activeId,()=>{stop();clear();}),watch(()=>group()?.children.map(item=>item.id).join('|'),()=>{selected=new Set(chosen().map(item=>item.id));schedulePaint();}));
 return ()=>{stop();closeMenu();dismissToast();dialog?.remove();layer.remove();cancelAnimationFrame(raf);for(const dispose of disposers)dispose();};
}
