/** 原版以“行x列”保存尺寸，界面按宽、高显示。 */
export function validSize(value){return typeof value==='string'&&/^[1-9]\d{0,2}x[1-9]\d{0,2}$/.test(value);}
export function parseSize(value){
 value=({mini:'1x1',small:'2x2',medium:'2x4'})[value]||value;
 const [h,w]=(validSize(value)?value:'1x1').split('x').map(Number);return {w,h};
}
/** 以网格实际内容区和可见高度计算上限，包含间距、留白和名称。 */
export function sizeLimits(grid,area){
 const size=Math.max(1,grid.size||1),x=Math.max(0,grid.x||0),y=Math.max(0,grid.y||0);
 return {w:Math.max(1,Math.min(grid.column||1,Math.floor((area.width+x)/(size+x)))),h:Math.max(1,Math.floor((area.height-area.padding-area.label+y)/(size+y)))};
}
/** 提交时再次限界，避免调整期间窗口变化造成越界。 */
export function clampSize(value,limits){return {w:Math.max(1,Math.min(limits.w,Math.floor(value.w)||1)),h:Math.max(1,Math.min(limits.h,Math.floor(value.h)||1))};}
/** 原组件只认识五种内容模板；外层尺寸独立，内部选择兼容模板避免空白。 */
export function contentSize(value){const {w,h}=parseSize(value);return h===1?(w===1?'1x1':'1x2'):w===1?'2x1':w>=4?'2x4':'2x2';}
/** 缩窗只收紧有效宽度，保存的尺寸偏好仍可在大屏恢复。 */
export function effectiveSize(value,columns){const size=parseSize(value);return {...size,w:Math.min(size.w,Math.max(1,columns||size.w))};}

/** 文件夹仅提供容纳空间，子图标的行列跨度读取自身配置。 */
export function folderItemLayout(value){const {w,h}=parseSize(value);return {gridColumn:`span ${w}`,gridRow:`span ${h}`};}
/** 展开文件夹按实际内容宽度限界，不改写组件的尺寸偏好。 */
export function folderDialogLayout(value,grid,width){
 const size=Math.max(1,grid.size||60),x=Math.max(0,grid.x||0),y=Math.max(0,grid.y||0),columns=Math.max(1,Math.floor((width+x)/(size+x)));
 const {w,h}=effectiveSize(value,columns);return {gridColumn:`span ${w}`,gridRow:`span ${h}`,width:`${w*size+(w-1)*x}px`,height:`${h*size+(h-1)*y}px`};
}
/** 单格文件夹保留缩略预览，其余尺寸始终使用桌面图标大小，不随容器拉伸。 */
export function folderPreviewMetrics(value,iconSize){
 const {w,h}=parseSize(value),size=Math.max(1,Number(iconSize)||60),compact=w===1&&h===1;
 return compact?{cell:size*.32,gap:size*.06,padding:size*.1}:{cell:size,gap:6,padding:w===1||h===1?0:8};
}

/** 自定义图标的范围先限制到页面容量，窄屏优先保证图标能放下。 */
export function layoutBounds(value,limits={w:999,h:999}){
 const max=clampSize(value?.max||limits,limits),min=clampSize(value?.min||{w:1,h:1},max);return {min,max};
}
/** 根据单图标最小、最大跨度限界，保持行x列协议。 */
export function fitLayout(value,bounds,limits={w:999,h:999}){
 const range=layoutBounds(bounds,limits),size=clampSize(value,range.max);return {w:Math.max(range.min.w,size.w),h:Math.max(range.min.h,size.h)};
}
/** 移动一个端点时联动另一端，始终保持最小值不大于最大值。 */
export function changeLayoutBound(bounds,edge,axis,value,limits){
 const next=layoutBounds(bounds,limits);next[edge][axis]=Math.max(1,Math.min(limits[axis],Math.floor(value)||1));
 if(edge==='min')next.max[axis]=Math.max(next.max[axis],next.min[axis]);else next.min[axis]=Math.min(next.min[axis],next.max[axis]);return next;
}
/** 关闭自动换行时按分组总占格把图标等比缩进最大宽度；低于 24px 保留最小值交给横向滚动。 */
export function singleRowMetrics({columns,width,size,gapX,gapY,radius,min=24}){
 if(!(columns>0)||!(width>0)||!(size>0))return null;
 const gapRatio=Math.max(0,gapX||0)/size;
 let next=Math.max(min,Math.min(size,Math.floor(width/(columns+gapRatio*Math.max(columns-1,0)))));
 let ratio=next/size,gap=Math.max(0,Math.round((gapX||0)*ratio));
 // 间距圆整后单行宽度可能多出几像素，逐个收紧尺寸直到落回可用宽度。
 while(next>min&&next*columns+gap*(columns-1)>width){next-=1;ratio=next/size;gap=Math.max(0,Math.round((gapX||0)*ratio));}
 return {column:columns,radius:Math.max(0,Math.round((radius||0)*ratio)),size:next,x:gap,y:Math.max(0,Math.round((gapY||0)*ratio)),width:next*columns+gap*(columns-1)+'px',gridTemplateColumns:`repeat(${columns}, ${next}px)`,gridAutoRows:`${next}px`};
}

/** 添加表单与右键滑块使用同一个实际网格测量口径。 */
export function measureSizeLimits(grid){
 const scroll=[...document.querySelectorAll('.icon-grid-scroll')].find(el=>el.getBoundingClientRect().width>0&&el.getBoundingClientRect().height>0);
 const main=scroll?.querySelector('.app-grid');if(!main)return {w:1,h:1};
 const rect=scroll.getBoundingClientRect(),style=getComputedStyle(main),title=main.querySelector('.app-item-title');
 const label=title&&getComputedStyle(title).display!=='none'?title.getBoundingClientRect().height:0;
 return sizeLimits(grid,{width:Math.min(scroll.clientWidth,main.getBoundingClientRect().width),height:Math.min(rect.height,window.innerHeight-Math.max(0,rect.top)),padding:parseFloat(style.paddingTop)||0,label});
}
