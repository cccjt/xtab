/** 严格相交才命中，支持反向拉框和追加选择。 */
export function selectInRect(items,start,end,previous=[]){
 const left=Math.min(start.x,end.x),right=Math.max(start.x,end.x),top=Math.min(start.y,end.y),bottom=Math.max(start.y,end.y);
 return [...new Set([...previous,...items.filter(item=>item.left<right&&item.right>left&&item.top<bottom&&item.bottom>top).map(item=>item.id)])];
}
/** 批量打开仅接受普通网页；文件夹展开去重，组件和系统动作不触发。 */
export function collectUrls(items){
 const urls=new Set();function visit(list){for(const item of list){if(item.type==='folder'){visit(item.children||[]);continue;}if(item.component)continue;try{const url=new URL(item.url);if(['http:','https:'].includes(url.protocol))urls.add(url.href);}catch{}}}visit(items);return [...urls];
}
/** 文件夹可承载独立组件，系统添加入口仍不参与合并。 */
export function canMergeSelection(items){
 const allowed=item=>item.type==='folder'?(item.children||[]).every(allowed):['icon','text','component'].includes(item.type)&&item.url!=='itab://add';
 return items.length>=2&&items.every(allowed);
}
/** 合并时扁平化已选文件夹，并保留每个子图标的配置、尺寸和先后顺序。 */
export function mergeItems(items,ids,id){
 const selected=new Set(ids),chosen=items.filter(item=>selected.has(item.id));if(!canMergeSelection(chosen))return null;
 const children=[];function flatten(list){for(const item of list)item.type==='folder'?flatten(item.children||[]):children.push(item);}flatten(chosen);
 const folder={id,name:'文件夹',type:'folder',size:'2x2',children,pos:chosen[0].pos?.clone?.()||chosen[0].pos};
 let inserted=false;return items.flatMap(item=>{if(!selected.has(item.id))return [item];if(inserted)return [];inserted=true;return [folder];});
}
/** 删除记录原索引以便撤销，不触碰未选项及其数据。 */
export function removeItems(items,ids){const selected=new Set(ids);return {items:items.filter(item=>!selected.has(item.id)),removed:items.flatMap((item,index)=>selected.has(item.id)?[{item,index}]:[])};}
/** 撤销只插回缺失项，不覆盖删除之后新增或修改的桌面数据。 */
export function restoreItems(items,removed){const next=[...items];for(const {item,index} of removed)if(!next.some(value=>value.id===item.id))next.splice(Math.min(index,next.length),0,item);return next;}
