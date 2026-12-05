/** 网格 FLIP 动画：先批量读取位置，再写入动画，避免逐个图标触发同步布局。 */
export class GridAnimator {
 constructor(items,options={}){this.items=items;this.duration=options.duration??200;this.easing=options.easing??'ease-out';this.placeholder=options.placeholder||null;this.prevRects=new WeakMap();}
 // 先保存仍在移动的图标位置，再取消旧 FLIP，连续拖动不会堆叠动画。
 snapshot(){
  const placeholder=this.placeholder||this.items.find(item=>item.classList.contains('drag-placeholder'))||document.querySelector('.drag-placeholder');
  for(const item of this.items){
   if(item.classList.contains('dragging'))continue;
   const hidden=item.classList.contains('drag-dragging')||item.style.display==='none',node=hidden&&placeholder?placeholder:item;
   if(node===item&&hidden)continue;
   const rect=node.getBoundingClientRect();if(rect.width>=1&&rect.height>=1)this.prevRects.set(item,{x:rect.left,y:rect.top});
  }
  for(const item of this.items)for(const animation of item.getAnimations())if(animation.id==='xtab-grid-flip')animation.cancel();
 }
 // 所有目标坐标都在启动第一条动画之前读取，保持同一布局快照。
 play(){
  const moves=[];
  for(const item of this.items){
   if(item.classList.contains('dragging'))continue;
   const before=this.prevRects.get(item);if(!before)continue;
   const after=item.getBoundingClientRect(),x=before.x-after.left,y=before.y-after.top;
   if(Math.abs(x)>=.5||Math.abs(y)>=.5)moves.push({item,x,y});
  }
  for(const {item,x,y} of moves){const animation=item.animate([{transform:`translate(${x}px, ${y}px)`},{transform:'translate(0, 0)'}],{duration:this.duration,easing:this.easing});animation.id='xtab-grid-flip';}
 }
 // 旧实例释放引用；下一次 snapshot 接管同一元素上的未结束动画。
 destroy(){this.items=[];}
}
