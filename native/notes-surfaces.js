/** 便签 iframe 只接收卡片和实际浮窗区域的鼠标事件，空白区域交还桌面。 */
export function notesClipPath(card,windows,width,height){
 const regions=card?[{x:card.left,y:card.top,width:card.right-card.left,height:card.bottom-card.top},...windows]:windows;
 const paths=[];
 for(const rect of regions.slice(0,128)){
  if(!rect||![rect.x,rect.y,rect.width,rect.height].every(Number.isFinite)||rect.width<=0||rect.height<=0)continue;
  const left=Math.max(0,rect.x),top=Math.max(0,rect.y),right=Math.min(width,rect.x+rect.width),bottom=Math.min(height,rect.y+rect.height);
  if(right>left&&bottom>top)paths.push(`M${left} ${top}H${right}V${bottom}H${left}Z`);
 }
 return paths.length?`path("${paths.join('')}")`:'inset(100%)';
}
