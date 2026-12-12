// 编辑器专用覆盖式滚动条，保留 textarea 的原生编辑、滚轮和选区行为。
export function attachCodeScrollbars(area) {
 const host=area.parentElement,cleanups=[],bars=[];let destroyed=false;
 // 统一登记监听器，关闭或恢复编辑器时不会留下旧节点引用。
 function listen(node,type,handler,options){node.addEventListener(type,handler,options);cleanups.push(()=>node.removeEventListener(type,handler,options));}
 // 滑块大小与位置按真实内容比例计算，行号始终跟随文本纵向偏移。
 function update(){
  if(destroyed)return;
  // 行号只跟随纵轴，配色层同时跟随双轴；不依赖叠加层的兄弟节点顺序。
  const gutter=host.querySelector('.xtab-code-gutter pre');if(gutter)gutter.style.transform=`translateY(-${area.scrollTop}px)`;
  const highlight=host.querySelector('.xtab-code-highlight');if(highlight)highlight.style.transform=`translate(-${area.scrollLeft}px, -${area.scrollTop}px)`;
  for(const bar of bars){
   const viewport=bar.vertical?area.clientHeight:area.clientWidth,total=bar.vertical?area.scrollHeight:area.scrollWidth;
   bar.range=Math.max(0,total-viewport);bar.track.hidden=bar.range<=1;
   if(bar.track.hidden)continue;
   const extent=bar.vertical?bar.track.clientHeight:bar.track.clientWidth,length=Math.min(extent,Math.max(28,extent*viewport/total));
   bar.travel=Math.max(0,extent-length);
   const offset=Math.max(0,Math.min(bar.range,area[bar.property]));
   bar.thumb.style[bar.vertical?'height':'width']=length+'px';
   bar.thumb.style.transform=`translate${bar.vertical?'Y':'X'}(${bar.range?offset/bar.range*bar.travel:0}px)`;
   bar.track.setAttribute('aria-valuemax',String(Math.round(bar.range)));bar.track.setAttribute('aria-valuenow',String(Math.round(offset)));
  }
 }
 // 拖动、轨道点击和键盘共用限幅逻辑，避免滑块越过内容两端。
 function scrollTo(bar,value){area[bar.property]=Math.max(0,Math.min(bar.range,value));update();}
 for(const vertical of [true,false]){
  const track=document.createElement('div'),thumb=document.createElement('span');
  track.className='xtab-code-scrollbar '+(vertical?'is-vertical':'is-horizontal');thumb.className='xtab-code-scrollbar-thumb';
  track.setAttribute('role','scrollbar');track.setAttribute('tabindex','0');track.setAttribute('aria-controls',area.id);
  track.setAttribute('aria-label',vertical?'代码纵向滚动':'代码横向滚动');track.setAttribute('aria-orientation',vertical?'vertical':'horizontal');track.setAttribute('aria-valuemin','0');
  track.append(thumb);host.append(track);
  const bar={vertical,track,thumb,property:vertical?'scrollTop':'scrollLeft',range:0,travel:0,drag:null};bars.push(bar);
  // 使用指针捕获，鼠标移出轨道后仍可平稳拖动，触摸和鼠标采用同一流程。
  listen(track,'pointerdown',event=>{
   if(event.button!==0)return;update();if(!bar.range||!bar.travel)return;
   event.preventDefault();event.stopPropagation();
   const point=vertical?event.clientY:event.clientX;
   if(event.target!==thumb){const rect=track.getBoundingClientRect(),length=(vertical?track.clientHeight:track.clientWidth)-bar.travel;scrollTo(bar,(point-(vertical?rect.top:rect.left)-length/2)/bar.travel*bar.range);}
   bar.drag={id:event.pointerId,start:point,offset:area[bar.property]};track.setAttribute('data-dragging','true');track.setPointerCapture(event.pointerId);
  });
  listen(track,'pointermove',event=>{if(bar.drag?.id!==event.pointerId)return;scrollTo(bar,bar.drag.offset+((vertical?event.clientY:event.clientX)-bar.drag.start)*bar.range/Math.max(1,bar.travel));});
  // 主动释放捕获，也处理浏览器取消拖动和节点隐藏的场景。
  function end(){const drag=bar.drag;bar.drag=null;track.setAttribute('data-dragging','false');if(drag&&track.hasPointerCapture(drag.id))track.releasePointerCapture(drag.id);}
  for(const type of ['pointerup','pointercancel','lostpointercapture'])listen(track,type,end);
  cleanups.push(end);
  // 独立滚动条可通过 Tab 访问；方向、翻页和首尾键直接控制对应轴。
  listen(track,'keydown',event=>{
   const viewport=vertical?area.clientHeight:area.clientWidth,offset=area[bar.property];let value;
   if(event.key==='Home')value=0;else if(event.key==='End')value=bar.range;
   else if(event.key==='PageUp')value=offset-viewport;else if(event.key==='PageDown')value=offset+viewport;
   else if(event.key===(vertical?'ArrowUp':'ArrowLeft'))value=offset-42;else if(event.key===(vertical?'ArrowDown':'ArrowRight'))value=offset+42;
   else return;event.preventDefault();event.stopPropagation();scrollTo(bar,value);
  });
  // 指针位于轨道上时也滚动代码，不把滚轮误交给外层弹窗。
  listen(track,'wheel',event=>{const delta=vertical?event.deltaY:event.deltaX||event.deltaY,unit=event.deltaMode===1?21:event.deltaMode===2?(vertical?area.clientHeight:area.clientWidth):1;event.preventDefault();event.stopPropagation();scrollTo(bar,area[bar.property]+delta*unit);},{passive:false});
 }
 listen(area,'scroll',update,{passive:true});listen(area,'input',update);
 const observer=new ResizeObserver(update);observer.observe(area);update();
 // ref 被清空时立即释放资源；源码更新由调用者在 DOM 更新后重新测量。
 return {update,destroy(){if(destroyed)return;destroyed=true;observer.disconnect();cleanups.forEach(cleanup=>cleanup());bars.forEach(bar=>bar.track.remove());}};
}
