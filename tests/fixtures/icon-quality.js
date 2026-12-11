import {fetchWebsiteIcon} from '../../native/url-icon-image.js';

// 仅模拟网络，图片生成、实际解码、来源提取和低清过滤都走生产实现。
document.querySelector('#run').onclick=async()=>{
 const output=document.querySelector('#result');output.textContent='验证中…';const resources=new Map(),requests=[];
 try{
  for(const [file,size,pad,color] of [['tiny',16,0,'#ed174c'],['small',32,0,'#ed174c'],['medium',48,0,'#ed174c'],['padded',128,56,'#ed174c'],['large',128,0,'#ed174c'],['logo',192,0,'#18864b'],['structured',128,0,'#773bd1']]){
   const canvas=document.createElement('canvas');canvas.width=canvas.height=size;const context=canvas.getContext('2d');context.fillStyle=color;context.fillRect(pad,pad,size-pad*2,size-pad*2);context.fillStyle='white';context.fillRect(size*.42,size*.2,size*.16,size*.6);
   resources.set('/'+file+'.png',await new Promise(resolve=>canvas.toBlob(resolve)));
  }
  resources.set('/vector.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 64 64"><rect width="64" height="64" fill="#176ae9"/><path d="M20 12L50 32L20 52Z" fill="white"/></svg>'],{type:'image/svg+xml'}));
  // 此夹具专测分辨率与来源；尾部补齐文件门槛，避免被大小规则提前排除。
  for(const [path,blob] of resources)resources.set(path,new Blob([blob,' '.repeat(Math.max(0,16*1024-blob.size))],{type:blob.type}));
  const html='<title>高清筛选</title>'+['tiny','small','medium','padded','large'].map(file=>`<link rel="icon" sizes="512x512" href="/${file}.png">`).join('')+'<link rel="icon" href="/vector.svg"><img alt="site logo" src="/logo.png"><img src="/article.png"><script type="application/ld+json">{"@type":"Organization","logo":{"url":"/structured.png"}}</script>';
  window.__XTAB_SERVICE=async(_service,params)=>{if(params.action==='abort')return;requests.push(params.url);const url=new URL(params.url);const blob=url.hostname==='quality.example'&&url.pathname==='/'?new Blob([html],{type:'text/html'}):resources.get(url.pathname);if(!blob)throw Error('无此资源');return {ok:true,url:params.url,body:[...new Uint8Array(await blob.arrayBuffer())],headers:{'content-type':blob.type}};};
  const result=await fetchWebsiteIcon('https://quality.example/',new AbortController().signal);
  const before=document.querySelector('#before');before.replaceChildren();
  for(const blob of resources.values()){const image=new Image(),src=URL.createObjectURL(blob);image.src=src;await image.decode();before.append(image);URL.revokeObjectURL(src);}
  document.querySelector('#after').replaceChildren(...result.icons.map(src=>{const image=new Image();image.src=src;return image;}));
  const valid=result.icons.length===4&&result.filtered===4&&!requests.some(url=>url.endsWith('/article.png'));
  output.textContent=`${valid?'PASS':'FAIL'}\n保留清晰且不同的图标：${result.icons.length} 张\n过滤低清及透明留白小图：${result.filtered} 张\n包含页面 Logo 与结构化 Logo，普通插图未抓取：${!requests.some(url=>url.endsWith('/article.png'))}`;
 }catch(error){output.textContent='FAIL：'+error.message;}
};
