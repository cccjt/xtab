import {prepareIconImage,uniqueIconImages} from '../../native/url-icon-image.js';

// 使用真实浏览器解码不同分辨率与留白的 SVG，覆盖像素提取和近似去重完整链路。
document.querySelector('#run').onclick=async()=>{
 const output=document.querySelector('#result');output.textContent='验证中…';
 try{
  const inputs=[];
  for(const color of ['red','blue'])for(const size of [16,32,48,64,128,256]){
   const pad=size%3*4,canvasSize=64+pad*2;
   const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${canvasSize} ${canvasSize}"><g transform="translate(${pad} ${pad})"><rect x="0" y="10" width="64" height="44" rx="10" fill="${color==='red'?'#ff0000':'#ffffff'}"/><path d="M25 20L45 32L25 44Z" fill="${color==='red'?'#ffffff':'#1890ff'}"/></g></svg>`;
   inputs.push(await prepareIconImage(new Blob([svg],{type:'image/svg+xml'}),true));
  }
  const icons=uniqueIconImages(inputs);
  for(const [id,images] of [['before',inputs.map(item=>item.src)],['after',icons]]){
   document.getElementById(id).replaceChildren(...images.map(src=>{const image=new Image();image.src=src;return image;}));
  }
  const sharp=icons.includes(inputs[5].src)&&icons.includes(inputs[11].src);
  output.textContent=`${icons.length===2&&sharp?'PASS':'FAIL'}：${inputs.length} 张 → ${icons.length} 张\n保留两种配色：${icons.length===2}\n均保留最高分辨率：${sharp}`;
 }catch(error){output.textContent='FAIL：'+error.message;}
};
