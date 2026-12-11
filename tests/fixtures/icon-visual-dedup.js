import {prepareIconImage,uniqueIconImages} from '../../native/url-icon-image.js';

// 先生成不同分辨率与留白的位图，覆盖真实低清来源的像素提取和近似去重完整链路。
document.querySelector('#run').onclick=async()=>{
 const output=document.querySelector('#result');output.textContent='验证中…';
 try{
  const inputs=[];
  for(const color of ['red','blue'])for(const size of [16,32,48,64,128,256]){
   const pad=size%3*4,canvasSize=64+pad*2;
   const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${canvasSize} ${canvasSize}"><g transform="translate(${pad} ${pad})"><rect x="0" y="10" width="64" height="44" rx="10" fill="${color==='red'?'#ff0000':'#ffffff'}"/><path d="M25 20L45 32L25 44Z" fill="${color==='red'?'#ffffff':'#1890ff'}"/></g></svg>`;
   const image=new Image();image.src='data:image/svg+xml;base64,'+btoa(svg);await image.decode();
   const canvas=document.createElement('canvas');canvas.width=canvas.height=size;canvas.getContext('2d').drawImage(image,0,0,size,size);
   const blob=await new Promise(resolve=>canvas.toBlob(resolve));inputs.push(await prepareIconImage(blob,true));
  }
  const icons=uniqueIconImages(inputs);
  for(const [id,images] of [['before',inputs.map(item=>item.src)],['after',icons]]){
   document.getElementById(id).replaceChildren(...images.map(src=>{const image=new Image();image.src=src;return image;}));
  }
  const sharp=icons.includes(inputs[5].src)&&icons.includes(inputs[11].src);
  output.textContent=`${icons.length===2&&sharp?'PASS':'FAIL'}：${inputs.length} 张 → ${icons.length} 张\n保留两种配色：${icons.length===2}\n均保留最高分辨率：${sharp}`;
 }catch(error){output.textContent='FAIL：'+error.message;}
};
