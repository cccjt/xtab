/* eslint-disable -- 保留原版预编译兼容方法；拖动碰撞由可读的 move 方法维护。 */
// 自由布局占位与碰撞排布算法，与拖拽引擎共用。
const i=(target,key,value)=>{target[key]=value};
class P{constructor(e){i(this,"cols",0),i(this,"items",[]),i(this,"itemMap",new Map),this.cols=e,this.items=[],this.itemMap=new Map}add(e){const t={...e};return this.items.push(t),this.itemMap.set(e.id,t),t}remove(e){const t=this.items.findIndex(t=>t.id===e);-1!==t&&this.items.splice(t,1),this.itemMap.delete(e)}get(e){return this.itemMap.get(e)}getAll(){return[...this.items]}getAllMap(){return this.items.reduce((e,t)=>(e[t.id]=t,e),{})}isOverlapping(e,t){return e.id!==t.id&&!(e.x+e.w<=t.x||t.x+t.w<=e.x||e.y+e.h<=t.y||t.y+t.h<=e.y)}getItemsInRect(e,t,i,n,s){const o={id:s,x:e,y:t,w:i,h:n};return this.items.filter(e=>this.isOverlapping(e,o))}isEmptyRect(e,t,i,n,s){return 0===this.getItemsInRect(e,t,i,n,s).length}
/** 拖动项固定在落点，碰撞项统一向右推移，行末放不下时换到下一行。 */
move(id, x, y) {
  const source = this.get(id)
  if (!source || source.fixed || (source.x === x && source.y === y)) return []
  // 多选已落定的条目是障碍：直接落到它上面时保留原位，碰撞链绕过占位。
  const fixed = this.items.filter((cell) => cell.fixed)
  if (fixed.some((cell) => this.isOverlapping({ ...source, x, y }, cell))) return []
  this.remove(id)
  const dragged = this.add({ ...source, x, y })
  const moved = [dragged]
  const placed = new Set([id])
  const pending = this.getItemsInRect(x, y, dragged.w, dragged.h, id)
  while (pending.length) {
    // 按原始位置处理同批碰撞，避免持久化列表顺序影响视觉上的推移顺序。
    pending.sort((a, b) => a.y - b.y || a.x - b.x)
    const item = pending.shift()
    if (placed.has(item.id)) continue
    this.remove(item.id)
    const next = { ...item }
    // 只避让已经落定的条目，其余邻居加入碰撞链，不能跳过它们去找空洞。
    do {
      next.x++
      if (next.x + next.w > this.cols + 1) {
        next.x = 1
        next.y++
      }
    } while ([...moved, ...fixed].some((cell) => this.isOverlapping(next, cell)))
    const collided = this.getItemsInRect(next.x, next.y, next.w, next.h, next.id)
    this.add(next)
    moved.push(next)
    placed.add(next.id)
    pending.push(...collided.filter((cell) => !placed.has(cell.id)))
  }
  return moved
}
findMovedFitPosition(e,t,i,n,s,o){if(s>i||o>n)return null;for(let r=t;r<=t+n-o;r++)for(let t=e;t<=e+i-s;t++)if(this.isEmptyRect(t,r,s,o))return{x:t,y:r};return null}findNearestPosition(e,t,i,n,s,o,r){const a=this.getFlowDirections(s,o),l=Math.max(this.cols,this.getArea().y,20)+i+n;for(let c=1;c<=l;c++)for(const{x:s,y:o}of this.getRingCandidates(e,t,c,a))if(s>=1&&o>=1&&s+i<=this.cols+1&&this.isEmptyRect(s,o,i,n))return{x:s,y:o};if(r){const e=this.findMovedFitPosition(r.x,r.y,r.w,r.h,i,n);if(e)return e}return this.findNearestEmptyPosition(e,t,i,n)}getFlowDirections(e,t){if(Math.abs(e)>=Math.abs(t)){if(e>0)return[[-1,0],[0,-1],[0,1],[1,0]];if(e<0)return[[1,0],[0,-1],[0,1],[-1,0]]}else{if(t>0)return[[0,-1],[-1,0],[1,0],[0,1]];if(t<0)return[[0,1],[-1,0],[1,0],[0,-1]]}return[[-1,0],[0,-1],[1,0],[0,1]]}getRingCandidates(e,t,i,n){const s=[],o=new Set,r=new Map(n.map(([e,t],i)=>[`${e},${t}`,i]));for(let a=0;a<=i;a++){const n=i-a,l=[{x:e+a,y:t+n,dx:1,dy:1},{x:e-a,y:t+n,dx:-1,dy:1},{x:e+a,y:t-n,dx:1,dy:-1},{x:e-a,y:t-n,dx:-1,dy:-1}];for(const e of l){const t=`${e.x},${e.y}`;o.has(t)||(o.add(t),s.push({x:e.x,y:e.y,priority:r.get(`${e.dx},${e.dy}`)??99}))}}return s.sort((e,t)=>e.priority-t.priority),s}clone(){const e=new P(this.cols);return e.itemMap=new Map,e.items=this.items.map(t=>{const i={...t};return e.itemMap.set(i.id,i),i}),e}maxPlaceX(e){return Math.max(this.cols-Math.min(e,this.cols)+1,1)}findFitPosition(e,t,i=1,n=1){e=Math.min(e,this.cols);const s=this.maxPlaceX(e);for(let o=n;;o++)for(let r=o===n?i:1;r<=s;r++)if(this.isEmptyRect(r,o,e,t))return{x:r,y:o}}findFitPositionFrom(e,t,i,n){return this.findFitPosition(i,n,e,t)}findAppendPosition(e,t){let i=0,n=0;this.items.forEach(e=>{const t=e.x+e.w-1,s=e.y+e.h-1;(s>n||s===n&&t>i)&&(i=t,n=s)});let s=1,o=1;return n&&(s=i+1,o=n,s>this.maxPlaceX(e)&&(s=1,o=n+1)),this.findFitPosition(e,t,s,o)}findNearestEmptyPosition(e,t,i,n){i=Math.min(i,this.cols);const s=this.maxPlaceX(i);e=Math.min(Math.max(+e||1,1),s),t=Math.max(+t||1,1);const o=Math.max(this.getArea().y,t)+n;let r=null,a=1/0;for(let l=1;l<=o;l++)for(let o=1;o<=s;o++){if(!this.isEmptyRect(o,l,i,n))continue;const s=Math.abs(o-e)+Math.abs(l-t);(s<a||s===a&&r&&(l<r.y||l===r.y&&o<r.x))&&(r={x:o,y:l},a=s)}return r||this.findFitPosition(i,n)}slideLeftStep(e){const t=e.x-1;return!(t<1||!this.isEmptyRect(t,e.y,e.w,e.h,e.id))&&(e.x=t,!0)}rangesOverlap(e,t,i,n){return!(t<=i||n<=e)}slideUpStep(e,t){const i=e.y-1;if(i<1)return!1;const n=this.maxPlaceX(e.w);let s=null;for(let o=1;o<=n;o++)this.rangesOverlap(o,o+e.w,t.x,t.x+e.w)&&this.isEmptyRect(o,i,e.w,e.h,e.id)&&(null===s||Math.abs(o-e.x)<Math.abs(s-e.x)||Math.abs(o-e.x)===Math.abs(s-e.x)&&o<s)&&(s=o);return null!==s&&(e.x=s,e.y=i,!0)}snapshotPos(){return this.items.reduce((e,t)=>(e[t.id]={x:t.x,y:t.y},e),{})}fit(){const e=this.snapshotPos();for(this.compactInPlace();this.fillReadingOrderGaps();)this.compactInPlace();return this.items.filter(t=>{const i=e[t.id];return i&&(t.x!==i.x||t.y!==i.y)})}compactInPlace(){let e=!0,t=0;const i=Math.max(this.items.length*(this.cols+this.getArea().y+2),1);for(;e&&t<i;){e=!1,t++;const i=this.snapshotPos();for(const t of[...this.items].sort((e,t)=>e.y-t.y||e.x-t.x))for(;this.slideUpStep(t,i[t.id]);)e=!0;for(const t of[...this.items].sort((e,t)=>e.x-t.x||e.y-t.y))for(;this.slideLeftStep(t);)e=!0}}canPlaceItem(e,t,i){return t>=1&&i>=1&&t+e.w<=this.cols+1&&this.isEmptyRect(t,i,e.w,e.h,e.id)}readingKey(e,t){return t*(this.cols+1)+e}lastOccupiedReadingKey(){let e=0;for(const t of this.items)e=Math.max(e,this.readingKey(t.x+t.w-1,t.y+t.h-1));return e}findNearestGapFiller(e,t){let i=null,n=1/0;for(const s of this.items){if(s.y<t||s.y===t&&s.x<=e)continue;if(!this.canPlaceItem(s,e,t))continue;const o=100*(Math.abs(s.x-e)+Math.abs(s.y-t))-s.w*s.h;(o<n||o===n&&i&&(s.y<i.y||s.y===i.y&&s.x<i.x))&&(i=s,n=o)}return i}fillReadingOrderGaps(){let e=!1;const t=Math.max(this.items.length*(this.cols+this.getArea().y+2),1);for(let i=0;i<t;i++){const t=this.lastOccupiedReadingKey();let i=null,n=null;e:for(let e=1;e<=this.getArea().y;e++)for(let s=1;s<=this.cols;s++){if(this.readingKey(s,e)>=t)break e;if(this.isEmptyRect(s,e,1,1)&&(n=this.findNearestGapFiller(s,e),n)){i={x:s,y:e};break e}}if(!n)break;n.x=i.x,n.y=i.y,e=!0}return e}getArea(){let e=1,t=1;return this.items.forEach(i=>{e=Math.max(e,i.x+i.w-1),t=Math.max(t,i.y+i.h-1)}),{x:e,y:t}}}
export { P as GridStore };
