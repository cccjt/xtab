/** 只允许壁纸库确认过的公开 JSON 接口；扩展内受 host_permissions 约束，网页版不启用。 */
function wallpaperApi(url){
 if(url.host==='commons.wikimedia.org'&&url.pathname==='/w/api.php')return !url.username&&!url.password;
 if((url.host==='upload.wikimedia.org'||url.host==='thumb.wikimedia.org')&&url.pathname.startsWith('/wikipedia/'))return !url.username&&!url.password;
 if((url.host==='upload.wikimedia.org'||url.host==='thumb.wikimedia.org')&&url.pathname.startsWith('/wikipedia/'))return !url.username&&!url.password;
 if(url.host==='commons.wikimedia.org'&&url.pathname==='/w/api.php')return !url.username&&!url.password;
 if((url.host==='upload.wikimedia.org'||url.host==='thumb.wikimedia.org')&&url.pathname.startsWith('/wikipedia/'))return !url.username&&!url.password;
 if((url.host==='upload.wikimedia.org'||url.host==='thumb.wikimedia.org')&&url.pathname.startsWith('/wikipedia/'))return !url.username&&!url.password;
 if(!globalThis.chrome?.runtime?.id||url.username||url.password)return false;
 return url.host==='www.bing.com'&&url.pathname==='/HPImageArchive.aspx'
  ||url.host==='wallhaven.cc'&&url.pathname.startsWith('/api/v1/')
  ||url.host==='commons.wikimedia.org'&&url.pathname==='/w/api.php';
}
/** 原版运行时只能读取本地资源；所有业务接口统一由宿主 src/auth.ts 发起。 */
export function localResourceUrl(input,base=location.href){
 const raw=input instanceof Request?input.url:String(input);
 if(/[\u0000-\u0020\\]/.test(raw))throw Error('资源地址无效');
 const url=new URL(raw,base),page=new URL(base);
 const sameHost=url.protocol===page.protocol&&url.host===page.host;
 const localBlob=url.protocol==='blob:'&&(url.origin===page.origin||url.href.startsWith('blob:'+page.protocol+'//'+page.host+'/'));
 if(localBlob||/^data:(image|audio|video)\//i.test(raw))return url.href;
 if(wallpaperApi(url))return url.href;
 if(!sameHost||!url.pathname.startsWith('/itab/')||url.username||url.password||url.search)throw Error('第三方请求已移除，请通过云创未来服务端接入');
 return url.href;
}
/** 提供本地文件读取并禁止 HTTP 重定向，不能用资源入口代理外部接口。 */
export function installLocalNetworkPolicy(scope=window){
 const originalFetch=scope.fetch.bind(scope);
 scope.fetch=(input,options={})=>{
  try{return originalFetch(localResourceUrl(input,scope.location.href),{...options,credentials:'omit',redirect:'error'});}catch(error){return Promise.reject(error);}
 };
 const open=scope.XMLHttpRequest.prototype.open;
 scope.XMLHttpRequest.prototype.open=function(method,url,...args){return open.call(this,method,localResourceUrl(url,scope.location.href),...args);};
}
