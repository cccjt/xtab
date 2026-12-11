import {fetchWebsiteIcon} from '../../native/url-icon-image.js';

// 仅替代网络响应；运行真实 HTML 解析、图片解码和候选收集。
const html=`<!doctype html><html><head><base href="https://news.google.com/assets/">
<title>新闻 &amp; 图标</title><link rel="icon" href="icon.svg?a=1&amp;b=2">
<link rel="modulepreload" href="https://gemini.gstatic.com/unwanted.js">
<link rel="stylesheet" href="https://example.org/unwanted.css">
<script src="https://example.org/unwanted.js"></script>
<script>window.iconParserExecuted=true</script></head><body>
<img src="https://example.org/unwanted.png"><iframe src="https://example.org/unwanted.html"></iframe>
<template><link rel="icon" href="https://example.org/hidden.svg"></template></body></html>`;
const violations=[],requests=[];
const track=event=>violations.push(event.violatedDirective+': '+event.blockedURI);
document.addEventListener('securitypolicyviolation',track);
// 旧解析器产生的策略事件属于分离文档；同样收集以复现截图中的错误。
const Parser=DOMParser;
window.DOMParser=class extends Parser{parseFromString(...args){const doc=super.parseFromString(...args);doc.addEventListener('securitypolicyviolation',track);return doc;}};
window.__XTAB_SERVICE=async(service,params)=>{
 if(params.action==='abort')return;
 requests.push(params.url);
 const isPage=params.url==='https://news.google.com/';
 if(!isPage&&params.url!=='https://news.google.com/assets/icon.svg?a=1&b=2')throw Error('无此图标');
 const body=isPage?html:'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="blue"/></svg>';
 // CSP 夹具的 SVG 补齐至文件门槛，保持关注解析安全而非文件大小。
 return {ok:true,url:params.url,body:[...new TextEncoder().encode(isPage?body:body.padEnd(16*1024,' '))],headers:{'content-type':isPage?'text/html':'image/svg+xml'}};
};
document.querySelector('#run').onclick=async()=>{
 violations.length=requests.length=0;
 const output=document.querySelector('#result'),before=document.baseURI;
 try{
  const result=await fetchWebsiteIcon('https://news.google.com/',new AbortController().signal);
  await new Promise(resolve=>setTimeout(resolve,100));
  const valid=result.name==='新闻 & 图标'&&result.icons.length===1&&document.baseURI===before&&!window.iconParserExecuted&&!violations.length&&!requests.some(url=>url.includes('unwanted')||url.includes('hidden'));
  output.textContent=`${valid?'PASS':'FAIL'}\n标题：${result.name}\n图标：${result.icons.length} 张\nCSP 违规：${violations.length}\n页面 base 未变：${document.baseURI===before}\n外部脚本未执行：${!window.iconParserExecuted}\n${violations.join('\n')}`;
 }catch(error){output.textContent='FAIL：'+error.message;}
};
