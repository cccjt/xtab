// 所有脚本共用浮动滚动条：隐藏原生槽位，滑块绘制在独立覆盖层，不改变内容尺寸。
(()=>{
 const style=document.createElement('style');
 style.textContent='html,html body,html body *{scrollbar-width:none!important;scrollbar-gutter:auto!important}html::-webkit-scrollbar,html body::-webkit-scrollbar,html body *::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}';
 document.head.append(style);
 const host=document.createElement('div');host.setAttribute('aria-hidden','true');
 host.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:2147483647';
 const shadow=host.attachShadow({mode:'closed'}),skin=document.createElement('style');
 skin.textContent='.thumb{position:fixed;border:0;padding:0;background:rgba(90,98,108,.28);border-radius:3px;pointer-events:auto;touch-action:none;opacity:0;transition:opacity .16s,background .16s}.thumb:hover,.thumb.dragging{background:rgba(90,98,108,.58)}';
 shadow.append(skin);document.documentElement.append(host);
 const thumbs=['y','x'].map(axis=>{const node=document.createElement('div');node.className='thumb';shadow.append(node);return {axis,node,travel:0,range:0};});
 let active=null,drag=null,frame=0,hideTimer;
 // 只针对可滚动容器绘制，不给 overflow:hidden 的内部布局添加滑块。
 function scrollable(node){if(!(node instanceof Element))return false;const css=getComputedStyle(node);return (node===document.scrollingElement||/(auto|scroll|overlay)/.test(css.overflowY+' '+css.overflowX))&&(node.scrollHeight>node.clientHeight+1||node.scrollWidth>node.clientWidth+1);}
 function hide(){if(!drag)thumbs.forEach(({node})=>node.style.opacity='0');}
 function update(){
  frame=0;if(!active?.isConnected){hide();return;}
  const page=active===document.scrollingElement,rect=page?{left:0,top:0,right:innerWidth,bottom:innerHeight}:active.getBoundingClientRect();
  const left=Math.max(0,rect.left+active.clientLeft),top=Math.max(0,rect.top+active.clientTop),right=Math.min(innerWidth,rect.right),bottom=Math.min(innerHeight,rect.bottom),css=getComputedStyle(active);
  for(const item of thumbs){const vertical=item.axis==='y',viewport=vertical?active.clientHeight:active.clientWidth,total=vertical?active.scrollHeight:active.scrollWidth,extent=(vertical?bottom-top:right-left)-4;
   if((!page&&!/(auto|scroll|overlay)/.test(vertical?css.overflowY:css.overflowX))||total<=viewport+1||extent<8){item.node.style.display='none';continue;}
   const length=Math.min(extent,Math.max(18,extent*viewport/total));item.range=total-viewport;item.travel=extent-length;
   const position=Math.max(0,Math.min(item.range,vertical?active.scrollTop:active.scrollLeft))/item.range*item.travel;
   Object.assign(item.node.style,{display:'block',opacity:'1',width:(vertical?3:length)+'px',height:(vertical?length:3)+'px',left:(vertical?right-5:left+2+position)+'px',top:(vertical?top+2+position:bottom-5)+'px'});
  }
 }
 function show(node){if(node)active=node;if(!active)return;clearTimeout(hideTimer);if(!frame)frame=requestAnimationFrame(update);hideTimer=setTimeout(hide,1000);}
 document.addEventListener('pointerover',event=>{if(drag||event.target===host)return;let node=event.target;while(node instanceof Element){if(scrollable(node)){show(node);return;}node=node.parentElement;}hide();},{passive:true});
 document.addEventListener('scroll',event=>{const node=event.target===document?document.scrollingElement:event.target;if(scrollable(node))show(node);},true);
 document.addEventListener('pointerleave',hide);
 // 滑块保留拖动能力，滚轮、触摸与键盘仍由原滚动容器处理。
 for(const item of thumbs){item.node.addEventListener('pointerdown',event=>{if(!active||event.button!==0)return;event.preventDefault();event.stopPropagation();drag={item,target:active,start:item.axis==='y'?event.clientY:event.clientX,offset:item.axis==='y'?active.scrollTop:active.scrollLeft};item.node.classList.add('dragging');item.node.setPointerCapture(event.pointerId);});
  item.node.addEventListener('pointermove',event=>{if(drag?.item!==item)return;const offset=drag.offset+((item.axis==='y'?event.clientY:event.clientX)-drag.start)*item.range/Math.max(1,item.travel);drag.target[item.axis==='y'?'scrollTop':'scrollLeft']=offset;show(drag.target);});
  const end=()=>{if(drag?.item!==item)return;drag=null;item.node.classList.remove('dragging');show(active);};item.node.addEventListener('pointerup',end);item.node.addEventListener('pointercancel',end);item.node.addEventListener('lostpointercapture',end);
 }
 window.addEventListener('resize',()=>{if(active)show(active);});
})();
