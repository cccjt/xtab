import {prepareIconImage} from '../../native/url-icon-image.js';

// 用相同矢量源验证转换分辨率、栅格保真与桌面宽图标的裁切方式。
document.querySelector('#run').onclick=async()=>{
 try{
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" fill="#1689fa"/><path d="M22 14L49 32L22 50Z" fill="white"/></svg>';
  const original=new Image();original.src='data:image/svg+xml;base64,'+btoa(svg);await original.decode();
  const canvas=document.createElement('canvas');canvas.width=canvas.height=16;canvas.getContext('2d').drawImage(original,0,0,16,16);
  const raster=await new Promise(resolve=>canvas.toBlob(resolve));
  const before=new Image();before.src=await prepareIconImage(raster);before.style.cssText='width:100%;height:100%;object-fit:cover';await before.decode();
  const after=new Image();after.src=await prepareIconImage(new Blob([svg],{type:'image/svg+xml'}));after.className='app-item-img';after.style.setProperty('--icon-fit','cover');await after.decode();
  document.querySelector('#before').replaceChildren(before);document.querySelector('#after').replaceChildren(after);
  const checks=[['SVG 输出 256px',after.naturalWidth===256],['小 PNG 不伪造高清像素',before.naturalWidth===16],['桌面完整显示图标',getComputedStyle(after).objectFit==='contain']];
  document.querySelector('#result').textContent=(checks.every(([,ok])=>ok)?'PASS':'FAIL')+'\n'+checks.map(([name,ok])=>`${name}：${ok}`).join('\n');
 }catch(error){document.querySelector('#result').textContent='FAIL：'+error.message;}
};
