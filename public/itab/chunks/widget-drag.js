import {widgetInteract,gridDraggableState} from './draggable-BlkQp43N.js?v=searchfix20261207';

/** 浮层手柄转交给所属网格，复用排序、自由布局、跨分组及保存流程。 */
export function bindWidgetDrag(element,getAnchor){
 const binding=widgetInteract(element,{styleCursor:false});
 binding.draggable({inertia:false,autoScroll:false,listeners:{start:event=>{
  const interaction=event.interaction;
  // 引擎确认真实移动后交接，不在按下或悬浮时提前启动排序。
  interaction.stop();
  const item=getAnchor()?.closest('[data-dragid]');
  if(!item||item.getAttribute('data-draggable')==='false')return;
  const root=item.closest('[data-dragroot]'),grid=gridDraggableState.interactions[root?.dataset.dragroot];
  if(grid)interaction.start({name:'drag'},grid.instance,item);
 }}});
 return ()=>binding.unset();
}
