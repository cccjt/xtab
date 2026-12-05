import fs from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';

const chunks=path.resolve('public/itab/chunks');
/** 只替换指定函数，版本变化时明确失败，避免静默漏改。 */
async function replaceFunction(file,contains,replacement){
 const text=await fs.readFile(file,'utf8'),root=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);let match;
 function visit(node){if(ts.isFunctionLike(node)&&node.getText(root).includes(contains))match=node;ts.forEachChild(node,visit);}
 visit(root);if(!match)throw Error('找不到壁纸函数：'+file+' / '+contains);
 await fs.writeFile(file,text.slice(0,match.getStart(root))+replacement+text.slice(match.end));
}
/** 正则删除固定分类条目，兼容重新生成后未标注的原始文案。 */
async function dropSegment(file,pattern){
 const text=await fs.readFile(file,'utf8'),re=new RegExp(pattern.source,'g');
 if(!re.test(text))throw Error('找不到壁纸分类：'+pattern);
 await fs.writeFile(file,text.replace(re,''));
}
/** 精确替换一次，找不到说明参考版本已变化。 */
async function replaceOnce(file,from,to){
 const text=await fs.readFile(file,'utf8');
 if(!text.includes(from))throw Error('找不到壁纸片段：'+path.basename(file)+' / '+from.slice(0,60));
 await fs.writeFile(file,text.split(from).join(to));
}

export async function patchItabWallpaper(target){
 const index=path.join(target,'chunks/index-CnFXHz1c.js');
 // 官方壁纸与 deepin 没有可用数据源，直接从分类列表移除，避免留下不可用入口。
 await dropSegment(index,/,{name:"官方壁纸[^"]*",source:"wallspic",icon:"photo"}/);
 await dropSegment(index,/,{name:"[Dd]eepin[^"]*",source:"deepin",icon:"steering-wheel"}/);
 // 分类侧栏使用各自的本地图标，不再统一渲染占位图。
 await replaceOnce(index,'style:B(`mask:url(/itab/offline/unavailable.svg) center/contain no-repeat`)','style:B(`mask:url(${e.icon||"/itab/setting/icon_wallpaper.svg"}) center/contain no-repeat`)');
 await replaceOnce(index,'icon:"palette"','icon:"/itab/setting/icon-wallpaper-color.svg"');
 await replaceOnce(index,'icon:"photo-edit"','icon:"/itab/setting/icon-wallpaper-custom.svg"');
 await replaceOnce(index,'icon:"heart"','icon:"/itab/setting/icon-wallpaper-favorite.svg"');
 // 分类侧栏使用各自的本地图标，不再统一渲染占位图。
 await replaceOnce(index,'style:B(`mask:url(/itab/offline/unavailable.svg) center/contain no-repeat`)','style:B(`mask:url(${e.icon||"/itab/setting/icon_wallpaper.svg"}) center/contain no-repeat`)');
 await replaceOnce(index,'icon:"palette"','icon:"/itab/setting/icon-wallpaper-color.svg"');
 await replaceOnce(index,'icon:"photo-edit"','icon:"/itab/setting/icon-wallpaper-custom.svg"');
 await replaceOnce(index,'icon:"heart"','icon:"/itab/setting/icon-wallpaper-favorite.svg"');
 // 旧版缓存可能仍含已下线的在线分类，打开壁纸库时强制刷新一次分类。
 await replaceOnce(index,'if(l(a),o.isExp){','if(l(a),!0){');
 await replaceOnce(index,'仅保存在本机，最多 ','图片登录后自动同步云端，本机最多 ');
 await replaceOnce(index,'个，不同步、不能收藏 ','个；未登录仅保存在本机 ');
 // 原版 OSS 上传已移除；自定义壁纸改走宿主 multipart 上传并同步到自有存储。
 await replaceFunction(index,'se({path:i,file:l.file})',
`async function m(e){if(e.size/1024/1024>20)return void te.error("不能超过20MB!");if(!Bo.includes(e.raw.type))return void te.error("不支持的类型文件!");const l=await pe(e.raw,{width:3840,quality:.96});ne("上传中...","loading");try{const t=await window.__XTAB_UPLOAD(l.file);a.value.wallpaper.src=t.url,a.value.wallpaper.thumb=t.url,a.value.wallpaper.type=4,a.value.wallpaper.name=t.name||"自定义壁纸",a.value.wallpaper.time=0,ne("上传成功","check"),Y("baseConfig"),window.__XTAB_WALLPAPERS_CHANGED&&window.__XTAB_WALLPAPERS_CHANGED()}catch(err){te.error((null==err?void 0:err.message)||"上传失败")}}`);

 const wallpaper=path.join(target,'chunks/wallpaper-Bj-bbvdk.js');
 // 网页版没有桌面壁纸切换按钮，移除对应的开关行，避免设置里出现无效项。
 await replaceOnce(wallpaper,',x("div",X,[I(o,{async:"",title:"桌面显示壁纸切换按钮",modelValue:V(W).wallpaper.switchBtn,"onUpdate:modelValue":s[5]||(s[5]=e=>V(W).wallpaper.switchBtn=e)},null,8,["modelValue"])])','');

 const wallpaper=path.join(target,'chunks/wallpaper-Bj-bbvdk.js');
 // 网页版没有桌面壁纸切换按钮，移除对应的开关行，避免设置里出现无效项。
 await replaceOnce(wallpaper,',x("div",X,[I(o,{async:"",title:"桌面显示壁纸切换按钮",modelValue:V(W).wallpaper.switchBtn,"onUpdate:modelValue":s[5]||(s[5]=e=>V(W).wallpaper.switchBtn=e)},null,8,["modelValue"])])','');

 const localVideo=path.join(target,'chunks/localVideo-DdtOwsjc.js');
 // 云端列表独立保存，避免被本机 manifest 过滤；渲染时合并本机与云端。
 await replaceOnce(localVideo,'U=null,E=[];',
  'U=null,E=[],WC=[];async function RC(){if(!window.__XTAB_SERVICE)return;try{const r=await window.__XTAB_SERVICE("wallpaper",{action:"mine"}),items=Array.isArray(r&&r.items)?r.items:[];WC.splice(0,WC.length,...items.filter(t=>t&&t.id).map(t=>({id:"cloud-"+t.id,kind:"image",name:t.name||"自定义壁纸",updatedAt:Date.parse(t.createdAt)||Date.now(),remote:{id:t.id,url:t.url,thumb:t.thumb||t.url}})))}catch{}V()}window.__XTAB_WALLPAPERS_CHANGED=()=>void RC();');
 await replaceOnce(localVideo,
  'function V(){const t=new Set(E.map(t=>t.id));for(const e of[W,S])for(const[r,n]of e)t.has(r)||(n&&URL.revokeObjectURL(n),e.delete(r));f.value=E.map(t=>({...t,poster:W.get(t.id)||"",src:S.get(t.id)||""}))}',
  'function V(){const t=new Set(E.map(t=>t.id));for(const e of[W,S])for(const[r,n]of e)t.has(r)||(n&&URL.revokeObjectURL(n),e.delete(r));const local=E.map(t=>({...t,poster:W.get(t.id)||t.remote?.thumb||"",src:S.get(t.id)||t.remote?.url||""}));const ids=new Set(local.map(t=>t.remote?.id).filter(Boolean));const cloud=WC.filter(t=>!ids.has(t.remote?.id)).map(t=>({...t,poster:t.remote?.thumb||"",src:t.remote?.url||"",online:!0}));f.value=[...local,...cloud]}');
 // 本地列表加载完成后追加云端列表。
 await replaceOnce(localVideo,'E=n,await X(t);','E=n,await X(t),await RC();');
 // 本机新增图片后同步上传，登录后其他设备能重新选择；失败仍保留本机可用。
 await replaceOnce(localVideo,
  'try{await T(m,"file",q(t,i)),await T(m,"poster.jpg",s);const e=[l,...E];await K(p,e),E=e,await X(p)}',
  'try{await T(m,"file",q(t,i)),await T(m,"poster.jpg",s);if("image"===a&&window.__XTAB_UPLOAD){try{const remote=await window.__XTAB_UPLOAD(new File([q(t,i)],t.name||"wallpaper",{type:i}));if(remote&&remote.url)l.remote={id:remote.id,url:remote.url,thumb:remote.url}}catch{}}const e=[l,...E];await K(p,e),E=e,await X(p)}');
 // 有云端地址时优先使用，桌面快照才能跨设备恢复；离线仍可从本机列表进入。
 await replaceOnce(localVideo,
  'function at(t,{remember:r=!0}={}){if(!(null==t?void 0:t.id))return;const n=e().value.wallpaper,a="video"===t.kind?2:1;if(D(n.src)===t.id&&O(n)&&Number(n.type)===a)return;r&&function(t){t&&!O(t)&&B(t)}(n);const s=Date.now();n.source="video"===t.kind?i:o,n.type=a,n.src=`opfs:${c}/${t.id}?t=${s}`,n.thumb=`opfs:${c}/${t.id}/poster?t=${s}`,n.name=t.name||"",n.time=0}',
  'function at(t,{remember:r=!0}={}){if(!(null==t?void 0:t.id))return;const n=e().value.wallpaper,a="video"===t.kind?2:1,remote=t.remote&&t.remote.url?t.remote:null;if((remote?n.src===remote.url:D(n.src)===t.id&&O(n))&&Number(n.type)===a)return;r&&function(t){t&&!O(t)&&B(t)}(n);const s=Date.now();n.source="video"===t.kind?i:o,n.type=a,n.src=remote?remote.url:`opfs:${c}/${t.id}?t=${s}`,n.thumb=remote?(remote.thumb||remote.url):`opfs:${c}/${t.id}/poster?t=${s}`,n.name=t.name||"",n.time=0}');
 // 删除云端项时同时删除自有存储资产。
 await replaceOnce(localVideo,'await Y();const r=E.findIndex(e=>e.id===t);if(r<0)return;',
  'await Y();const cloudItem=WC.find(e=>e.id===t);if(cloudItem&&cloudItem.remote&&cloudItem.remote.id){try{await window.__XTAB_SERVICE("wallpaper",{action:"deleteMine",id:cloudItem.remote.id})}catch{}const active=e().value.wallpaper;WC.splice(WC.indexOf(cloudItem),1);if(active.src===cloudItem.remote.url){const next=[...E,...WC].find(t=>t.id!==cloudItem.id);next?at(next,{remember:!1}):ot()}V();return}const r=E.findIndex(e=>e.id===t);if(r<0)return;const remoteId=r>=0&&E[r].remote?E[r].remote.id:null;');
 await replaceOnce(localVideo,'E=E.filter(e=>e.id!==t),await K(o,E),V(),a&&',
  'E=E.filter(e=>e.id!==t),await K(o,E),V(),remoteId&&window.__XTAB_SERVICE("wallpaper",{action:"deleteMine",id:remoteId}).catch(()=>{}),a&&');
}
