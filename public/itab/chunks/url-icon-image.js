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
 const url=websiteUrl(value),site=new URL(url),candidates=[new URL('/favicon.ico',url).href];let name='';
 // 部分裸域会跳转到 HTTP 的 www 站点；补试其 HTTPS 图标，避免混合内容阻断。
 if(!site.hostname.startsWith('www.')&&/\.[a-z]/i.test(site.hostname)){
  const www=new URL('/favicon.ico',url);www.protocol='https:';www.hostname='www.'+site.hostname;candidates.push(www.href);
 }
 async function request(target){
  if(signal.aborted)throw Error('已取消获取');const requestKey='url-icon:'+crypto.randomUUID();
  const abort=()=>{void window.__XTAB_SERVICE('scriptFetch',{action:'abort',requestKey}).catch(()=>{});};
  signal.addEventListener('abort',abort,{once:true});
  try{const response=await window.__XTAB_SERVICE('scriptFetch',{requestKey,url:websiteUrl(target),options:{timeout:5000,credentials:'omit'}});if(signal.aborted)throw Error('已取消获取');if(!response.ok)throw Error('站点响应异常');return response;}
  finally{signal.removeEventListener('abort',abort);}
 }
 try{
  const page=await request(url),html=new TextDecoder().decode(new Uint8Array(page.body)),doc=new DOMParser().parseFromString(html,'text/html');
  name=doc.querySelector('title')?.textContent?.trim().slice(0,40)||'';
  // 相对图标以最终页面地址解析；HTTPS 输入不随上游重定向降级到 HTTP。
  const base=new URL(page.url||url);if(site.protocol==='https:')base.protocol='https:';
  candidates.unshift(new URL('/favicon.ico',base).href);
  for(const link of [...doc.querySelectorAll('link[rel]')].filter(link=>(link.getAttribute('rel')||'').split(/\s+/).some(rel=>/^(?:icon|apple-touch-icon(?:-precomposed)?)$/i.test(rel))).slice(0,3)){
   try{const href=link.getAttribute('href');if(!href)continue;const icon=new URL(href,base);if(site.protocol==='https:'&&icon.protocol==='http:')icon.protocol='https:';candidates.unshift(websiteUrl(icon.href));}catch{}
  }
 }catch{if(signal.aborted)throw Error('已取消获取');}
 for(const target of [...new Set(candidates)]){
  try{const response=await request(target),blob=new Blob([new Uint8Array(response.body)],{type:response.headers?.['content-type']||'image/x-icon'});return {name,src:await prepareIconImage(blob)};}
  catch{if(signal.aborted)throw Error('已取消获取');}
 }
 throw Error('无法获取站点图标，可使用文字图标或上传图片');
}
