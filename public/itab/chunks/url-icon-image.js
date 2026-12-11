import {websiteUrl} from './script-model.js?v=v1118';

// 取图片边缘的主底色延展卡片；透明或杂色边缘使用白底，不让中间 Logo 决定背景。
export function iconBackground(pixels,width,height){
 const bins=new Map(),border=Math.max(1,Math.round(Math.min(width,height)/16));let count=0,opaque=0;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  if(x>=border&&x<width-border&&y>=border&&y<height-border)continue;count++;
  const i=(y*width+x)*4;if(pixels[i+3]<240)continue;opaque++;
  const rgb=[pixels[i],pixels[i+1],pixels[i+2]],key=rgb.map(value=>Math.round(value/24)).join(',');
  const bin=bins.get(key)||{count:0,total:[0,0,0]};bin.count++;rgb.forEach((value,index)=>bin.total[index]+=value);bins.set(key,bin);
 }
 const dominant=[...bins.values()].sort((a,b)=>b.count-a.count)[0];
 if(!dominant||opaque<count*.6||dominant.count<opaque*.6)return '#ffffff';
 return '#'+dominant.total.map(value=>Math.round(value/dominant.count).toString(16).padStart(2,'0')).join('');
}

// 仅解码已保存的本地图片，不为配色发起第三方请求。
export async function readIconBackground(src){
 if(!String(src).startsWith('data:image/'))return '#ffffff';
 const image=new Image();let timer;
 try{
  await new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(Error('图片读取超时')),5000);image.onload=resolve;image.onerror=()=>reject(Error('无法读取图标'));image.src=src;});
  const canvas=document.createElement('canvas');canvas.width=canvas.height=32;
  const context=canvas.getContext('2d');context.drawImage(image,0,0,32,32);
  return iconBackground(context.getImageData(0,0,32,32).data,32,32);
 }finally{clearTimeout(timer);image.onload=image.onerror=null;image.src='';}
}

// 首屏后修复旧表单遗留的默认蓝底；显式手动选色、非默认颜色及编辑中的图片均保留。
export async function repairLegacyIconBackgrounds(items){
 const pending=[];let changed=false,cursor=0;
 const visit=rows=>{for(const item of rows||[]){if(item.customIcon&&item.type==='icon'&&!item.iconBackgroundMode&&(!item.backgroundColor||item.backgroundColor.toLowerCase()==='#1890ff')&&String(item.src).startsWith('data:image/'))pending.push(item);if(Array.isArray(item.children))visit(item.children);}};
 visit(items);
 async function worker(){while(cursor<pending.length){const item=pending[cursor++],src=item.src,color=item.backgroundColor;
  try{const background=await readIconBackground(src);if(item.src===src&&item.type==='icon'&&item.backgroundColor===color&&!item.iconBackgroundMode){item.backgroundColor=background;item.iconBackgroundMode='auto';changed=true;}}catch{/* 损坏的旧图片不阻塞其他图标。 */}
 }}
 await Promise.all(Array.from({length:Math.min(4,pending.length)},worker));return changed;
}

// 将上传或站点图标转为小尺寸 PNG，桌面快照不保存临时 blob 地址或外部图片依赖。
export async function prepareIconImage(blob,details=false){
 if(!(blob instanceof Blob)||!blob.size)throw Error('请选择有效图片');
 const source=URL.createObjectURL(blob),image=new Image();let timer;
 try{
  await new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(Error('图片读取超时')),10000);image.onload=resolve;image.onerror=()=>reject(Error('无法读取图片，请选择 PNG、JPEG、WebP、GIF 或 SVG'));image.src=source;});
  // SVG 按目标像素直接绘制，避免先生成 16px PNG 再被桌面放大；位图不放大伪造清晰度。
  const targetScale=256/Math.max(image.naturalWidth,image.naturalHeight),scale=/^image\/svg\+xml(?:;|$)/i.test(blob.type)?targetScale:Math.min(1,targetScale),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
  const src=canvas.toDataURL('image/png');if(!details)return src;
  // 比较时裁掉透明留白并统一到 32px；保存的图片保持原始比例和留白。
  const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
  let left=canvas.width,top=canvas.height,right=-1,bottom=-1,maxAlpha=0;
  for(let i=3;i<data.length;i+=4)maxAlpha=Math.max(maxAlpha,data[i]);
  // 忽略低清图标边缘的半透明晕圈，避免留白边界随分辨率变化；半透明图标按自身最大透明度计算。
  for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++)if(data[(y*canvas.width+x)*4+3]>=Math.max(1,maxAlpha/2)){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
  if(right<left)throw Error('图标图片为空');
  const width=right-left+1,height=bottom-top+1,sample=document.createElement('canvas');sample.width=sample.height=32;
  const context=sample.getContext('2d');context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';context.drawImage(canvas,left,top,width,height,0,0,32,32);
  const pixels=context.getImageData(0,0,32,32).data;
  // 预乘透明度，透明像素隐藏的 RGB 不参与比较，同时保留透明底与实色底的区别。
  for(let i=0;i<pixels.length;i+=4)for(let channel=0;channel<3;channel++)pixels[i+channel]=Math.round(pixels[i+channel]*pixels[i+3]/255);
  return {src,pixels,aspect:width/height,quality:width*height};
 }finally{clearTimeout(timer);image.onload=image.onerror=null;image.src='';URL.revokeObjectURL(source);}
}

/** 按归一化像素近似去重，允许缩放/抗锯齿误差，保留明显不同的配色与轮廓。 */
export function uniqueIconImages(images){
 function similar(a,b){
  if(a.src===b.src)return true;
  if(!a.pixels||!b.pixels||a.pixels.length!==b.pixels.length)return false;
  if(a.aspect&&b.aspect&&Math.abs(Math.log(a.aspect/b.aspect))>.22)return false;
  let total=0,changed=0;
  for(let i=0;i<a.pixels.length;i+=4){let delta=0;for(let c=0;c<4;c++)delta+=Math.abs(a.pixels[i+c]-b.pixels[i+c]);delta/=4;total+=delta;if(delta>48)changed++;}
  const count=a.pixels.length/4;return total/count<=14&&changed/count<=.1;
 }
 // 先用清晰版本作为比较基准，避免低清版本各自成组后留下重复项。
 const ranked=images.filter(Boolean).map((image,order)=>({... (typeof image==='string'?{src:image}:image),order})).sort((a,b)=>(b.quality||0)-(a.quality||0)),unique=[];
 for(const candidate of ranked){
  const match=unique.find(item=>similar(item,candidate));
  if(!match)unique.push(candidate);else match.order=Math.min(match.order,candidate.order);
 }
 // 清晰候选靠前并作为默认选择，只有分辨率相同时才按来源顺序展示。
 return unique.sort((a,b)=>(b.quality||0)-(a.quality||0)||a.order-b.order).slice(0,12).map(image=>image.src);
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
   if(!signal.aborted)results[index]=await prepareIconImage(blob,true);
  }catch{/* 不可访问或无法解码的候选不影响其他图标。 */}
 }}
 await Promise.all(Array.from({length:Math.min(4,targets.length)},()=>worker()));
 if(signal.aborted)throw Error('已取消获取');
 const icons=uniqueIconImages(results);
 if(icons.length)return {name,src:icons[0],icons};
 throw Error('无法获取站点图标，可使用文字图标或上传图片');
}
