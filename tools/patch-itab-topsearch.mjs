import fs from 'node:fs/promises';
import path from 'node:path';

/** 原热搜组件的离线边界适配：空订阅、多个卡片及异步切换都不能破坏原版界面。 */
export async function patchItabTopsearch(target='public/itab'){
 const card=path.join(target,'chunks/icon-Bd_tbDna.js');let source=await fs.readFile(card,'utf8');
 source=source.replace('w.value.topSearch[0].id','w.value.topSearch?.[0]?.id')
  .replace('async function A(t){','async function A(t,event){')
  .replace('document.querySelector(".topsearch-icon-content").scrollTop=0','event?.currentTarget?.closest(".topsearch-icon")?.querySelector(".topsearch-icon-content")?.scrollTo(0,0)')
  .replaceAll('e=>A(t)','e=>A(t,e)')
  .replace('if(z.hostList=o,i.isExp)','if(e===z.activeId&&(z.hostList=o),i.isExp)')
  .replace('e===z.hotType[0].id','e===z.hotType[0]?.id')
  .replace('}z.hostList=o}','}e===z.activeId&&(z.hostList=o)}');
 await fs.writeFile(card,source);
 const detail=path.join(target,'chunks/index-BAzQNMi2.js');source=await fs.readFile(detail,'utf8');
 // 类别接口暂缓时沿用真实订阅名称并使用本地通用标志，避免出现破图。
 source=source.replace('id:a.id,name:a.name}]','id:a.id,name:a.name,icon:i?.icon||"/itab/offline/82740fa8e938036e.svg"}]')
  .replaceAll(' 暂无数据 ',' 热搜服务暂未接入 ')
  .replace(' 热搜数据来自公开平台，实时聚合展示 ',' 热搜数据服务暂未接入 ');
 await fs.writeFile(detail,source);
}
