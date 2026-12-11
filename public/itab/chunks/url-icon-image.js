import {websiteUrl} from './script-model.js?v=v1118';

// 将上传或站点图标转为小尺寸 PNG，桌面快照不保存临时 blob 地址或外部图片依赖。
export async function prepareIconImage(blob){
 if(!(blob instanceof Blob)||!blob.size)throw Error('请选择有效图片');
 const source=URL.createObjectURL(blob),image=new Image();let timer;
 try{
  await new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(Error('图片读取超时')),10000);image.onload=resolve;image.onerror=()=>reject(Error('无法读取图片，请选择 PNG、JPEG、WebP、GIF 或 SVG'));image.src=source;});
  const scale=Math.min(1,256/Math.max(image.naturalWidth,image.naturalHeight)),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);return canvas.toDataURL('image/png');
 }finally{clearTimeout(timer);image.onload=image.onerror=null;image.src='';URL.revokeObjectURL(source);}
}

// 复用宿主直连通道，不携带账号凭据；网页仍遵循目标站点的 CORS 策略。
export async function fetchWebsiteIcon(value,signal){
 const url=websiteUrl(value),site=new URL(url),candidates=[],fallbacks=[url],manifests=[],deadline=Date.now()+20000;let name='';
 // 图标和清单只使用 HTTP(S)，保留原有 HTTPS 防降级规则。
 function resolve(href,base){const target=new URL(href,base);if(site.protocol==='https:'&&target.protocol==='http:')target.protocol='https:';return websiteUrl(target.href);}
 function add(href,base,list=candidates){if(!href)return;try{const target=resolve(href,base);if(!list.includes(target))list.push(target);}catch{}}
 async function request(target){
  if(signal.aborted)throw Error('已取消获取');const requestKey='url-icon:'+crypto.randomUUID();
  const abort=()=>{void window.__XTAB_SERVICE('scriptFetch',{action:'abort',requestKey}).catch(()=>{});};
  signal.addEventListener('abort',abort,{once:true});
  try{const response=await window.__XTAB_SERVICE('scriptFetch',{requestKey,url:websiteUrl(target),options:{timeout:5000,credentials:'omit'}});if(signal.aborted)throw Error('已取消获取');if(!response.ok)throw Error('站点响应异常');return response;}
  finally{signal.removeEventListener('abort',abort);}
 }
 try{
  const page=await request(url),html=new TextDecoder().decode(new Uint8Array(page.body));
  // base 在惰性文档中也可能检查 CSP；先将 base/link 改为无资源行为的标签，再解析模板且绝不插入页面。
  const template=document.createElement('template');template.innerHTML=html.replace(/<(\/?)(base|link)(?=[\s/>])/gi,(_,close,tag)=>`<${close}xtab-icon-${tag.toLowerCase()}`);const doc=template.content;
  name=doc.querySelector('title')?.textContent?.trim().slice(0,40)||'';
  // 相对图标以最终页面地址解析；HTTPS 输入不随上游重定向降级到 HTTP。
  let base=resolve(page.url||url,url);fallbacks.unshift(base);
  try{const href=doc.querySelector('xtab-icon-base[href]')?.getAttribute('href');if(href)base=resolve(href,base);}catch{}
  for(const link of doc.querySelectorAll('xtab-icon-link[rel]')){
   const rel=(link.getAttribute('rel')||'').split(/\s+/),href=link.getAttribute('href');
   if(rel.some(value=>/^(?:icon|apple-touch-icon(?:-precomposed)?|mask-icon)$/i.test(value)))add(href,base);
   if(rel.some(value=>/^manifest$/i.test(value)))add(href,base,manifests);
  }
 }catch{if(signal.aborted)throw Error('已取消获取');}
 // 清单图标相对清单最终地址解析；单个清单失败不影响网页图标。
 for(const target of manifests.slice(0,2)){
  if(Date.now()>=deadline)break;
  try{const response=await request(target),manifest=JSON.parse(new TextDecoder().decode(new Uint8Array(response.body)));
   if(Array.isArray(manifest.icons))for(const icon of manifest.icons.slice(0,24))add(icon?.src,response.url||target);
  }catch{if(signal.aborted)throw Error('已取消获取');}
 }
 // 常用路径兜底，裸域额外尝试 www；声明图标优先于猜测路径。
 if(!site.hostname.startsWith('www.')&&/\.[a-z]/i.test(site.hostname)){const www=new URL(url);www.protocol='https:';www.hostname='www.'+site.hostname;fallbacks.push(www.href);}
 for(const base of fallbacks)for(const path of ['/favicon.ico','/favicon.svg','/favicon.png','/apple-touch-icon.png','/apple-touch-icon-precomposed.png'])add(path,base);
 // 最多四路并发、32 个地址；超过时间预算不启动新请求，结果按来源顺序稳定展示。
 const targets=candidates.slice(0,32),results=new Array(targets.length);let cursor=0;
 async function worker(){while(cursor<targets.length&&!signal.aborted&&Date.now()<deadline){const index=cursor++;
  try{const response=await request(targets[index]),blob=new Blob([new Uint8Array(response.body)],{type:response.headers?.['content-type']||'image/x-icon'});
   if(!signal.aborted)results[index]=await prepareIconImage(blob);
  }catch{/* 不可访问或无法解码的候选不影响其他图标。 */}
 }}
 await Promise.all(Array.from({length:Math.min(4,targets.length)},()=>worker()));
 if(signal.aborted)throw Error('已取消获取');
 const icons=[...new Set(results.filter(Boolean))].slice(0,12);
 if(icons.length)return {name,src:icons[0],icons};
 throw Error('无法获取站点图标，可使用文字图标或上传图片');
}
