export interface LinkItem { id:string; kind:'link'; name:string; url:string; color:string; glyph?:string }
export interface FolderItem { id:string; kind:'folder'; name:string; color:string; children:LinkItem[] }
export type Item=LinkItem|FolderItem;
export interface Group {id:string;name:string;icon:string;items:Item[]}
export interface Todo {id:string;text:string;done:boolean}
export interface Widget {id:string;kind:'calendar'|'todo'|'note'|'countdown';title:string;text?:string;date?:string;todos?:Todo[];size:'normal'|'wide'}
export interface Settings {wallpaper:'alpine'|'dusk'|'forest'|'ocean';blur:number;shade:number;iconSize:number;gap:number;showSeconds:boolean;newWindow:boolean;engine:'bing'|'baidu'|'google';showWidgets:boolean}
export interface Desktop {schemaVersion:1;groups:Group[];widgets:Widget[];settings:Settings}
export const MAX_BYTES=1024*1024;
/** 不复用原扩展推广链接，所有站点直达公开主页。 */
export function createDesktop():Desktop {
 const link=(id:string,name:string,url:string,color:string,glyph:string):LinkItem=>({id,kind:'link',name,url,color,glyph});
 return {schemaVersion:1,groups:[{id:'home',name:'我的主页',icon:'home',items:[
 link('bilibili','哔哩哔哩','https://www.bilibili.com','#f47ba5','哔'),link('github','GitHub','https://github.com','#24292f','GH'),link('zhihu','知乎','https://www.zhihu.com','#2586fb','知'),link('douban','豆瓣','https://www.douban.com','#42bd56','豆'),link('taobao','淘宝','https://www.taobao.com','#ff6a20','淘'),link('jd','京东','https://www.jd.com','#e94c4c','京'),link('xiaohongshu','小红书','https://www.xiaohongshu.com','#ff3158','红'),link('music','网易云音乐','https://music.163.com','#e64950','♪'),
 {id:'tools',kind:'folder',name:'常用工具',color:'#e4ecfb',children:[link('translate','翻译','https://translate.google.com','#548ae6','译'),link('figma','Figma','https://www.figma.com','#333849','F'),link('notion','Notion','https://www.notion.so','#202329','N'),link('map','高德地图','https://www.amap.com','#43abf2','↗')]},link('youtube','YouTube','https://www.youtube.com','#f34141','▶'),link('juejin','掘金','https://juejin.cn','#2877fb','掘'),link('wechat','微信读书','https://weread.qq.com','#3686e8','读')
 ]},{id:'work',name:'工作空间',icon:'work',items:[link('gitee','Gitee','https://gitee.com','#c71d23','G'),link('feishu','飞书','https://www.feishu.cn','#3882f6','飞'),link('yuque','语雀','https://www.yuque.com','#36b378','语')]},{id:'design',name:'设计灵感',icon:'design',items:[link('dribbble','Dribbble','https://dribbble.com','#df6c9a','D'),link('huaban','花瓣','https://huaban.com','#ee5c6b','花'),link('unsplash','Unsplash','https://unsplash.com','#23272d','U')]}],widgets:[
 {id:'calendar',kind:'calendar',title:'日历',size:'normal'},
 {id:'note',kind:'note',title:'随手记',text:'留一点空白，\n给今天的好想法。',size:'normal'},
 {id:'todo',kind:'todo',title:'今日待办',todos:[],size:'wide'},
 {id:'countdown',kind:'countdown',title:'期待下一次出发',date:new Date(Date.now()+30*86400000).toISOString().slice(0,10),size:'normal'}],settings:{wallpaper:'alpine',blur:0,shade:18,iconSize:60,gap:28,showSeconds:false,newWindow:true,engine:'bing',showWidgets:true}};
}
/** 只接受普通网页协议，并为省略协议的域名补齐 HTTPS。 */
export function normalizeUrl(value:string):string {let raw=value.trim();if(!raw)throw Error('请输入网址');if(!/^[a-z][a-z\d+.-]*:/i.test(raw))raw='https://'+raw;const url=new URL(raw);if(!['https:','http:'].includes(url.protocol)||!url.hostname||url.username||url.password)throw Error('仅支持 http / https 网站地址');return url.href;}
/** 严格校验外部备份和云快照，再通过 JSON 克隆去除响应式代理。 */
export function validateDesktop(value:unknown):Desktop {
 const json=JSON.stringify(value);if(!json||new TextEncoder().encode(json).length>MAX_BYTES)throw Error('桌面数据不能超过 1 MiB');
 const d=JSON.parse(json) as Desktop;
 if(!d||d.schemaVersion!==1||Object.keys(d).sort().join(',')!=='groups,schemaVersion,settings,widgets')throw Error('不支持的备份格式');
 const ids=new Set<string>();
 const str=(s:unknown,max:number,empty=false)=>{if(typeof s!=='string'||(!empty&&!s.trim())||s.length>max)throw Error('备份中的文字字段无效');};
 const keys=(value:object,required:string[],optional:string[]=[])=>{if(!value||typeof value!=='object'||required.some(k=>!Object.hasOwn(value,k))||Object.keys(value).some(k=>!required.includes(k)&&!optional.includes(k)))throw Error('备份字段无效');};
 const id=(s:unknown)=>{str(s,80);if(ids.has(s as string))throw Error('备份中的标识重复');ids.add(s as string);};
 const color=(s:unknown)=>{if(typeof s!=='string'||!/^#[0-9a-f]{3,8}$/i.test(s))throw Error('颜色格式无效');};
 const item=(x:Item,nested=false)=>{if(!x)throw Error('图标无效');id(x.id);str(x.name,60);color(x.color);if(x.kind==='link'){keys(x,['id','kind','name','url','color'],['glyph']);str(x.url,2048);x.url=normalizeUrl(x.url);if(x.glyph!==undefined)str(x.glyph,4,true);}else if(x.kind==='folder'&&!nested&&Array.isArray(x.children)&&x.children.length<=200){keys(x,['id','kind','name','color','children']);x.children.forEach(c=>item(c,true));}else throw Error('文件夹结构无效');};
 if(!Array.isArray(d.groups)||!d.groups.length||d.groups.length>30)throw Error('分组数量须为 1 至 30');
 d.groups.forEach(g=>{keys(g,['id','name','icon','items']);id(g.id);str(g.name,40);str(g.icon,20);if(!Array.isArray(g.items)||g.items.length>200)throw Error('每组最多 200 个图标');g.items.forEach(x=>item(x));});
 if(!Array.isArray(d.widgets)||d.widgets.length>20)throw Error('最多添加 20 个组件');
 d.widgets.forEach(w=>{keys(w,['id','kind','title','size'],['text','date','todos']);id(w.id);str(w.title,60);if(!['calendar','todo','note','countdown'].includes(w.kind)||!['normal','wide'].includes(w.size))throw Error('组件格式无效');if(w.text!==undefined)str(w.text,20000,true);if(w.date!==undefined&&(!/^\d{4}-\d{2}-\d{2}$/.test(w.date)||!Number.isFinite(new Date(w.date).getTime())||new Date(w.date).toISOString().slice(0,10)!==w.date))throw Error('日期格式无效');if(w.todos!==undefined){if(!Array.isArray(w.todos)||w.todos.length>200)throw Error('待办内容无效');w.todos.forEach(t=>{keys(t,['id','text','done']);id(t.id);str(t.text,200);if(typeof t.done!=='boolean')throw Error('待办状态无效');});}});
 const s=d.settings;if(!s||!['alpine','dusk','forest','ocean'].includes(s.wallpaper)||!['bing','baidu','google'].includes(s.engine))throw Error('设置格式无效');
 keys(s,['wallpaper','blur','shade','iconSize','gap','showSeconds','newWindow','engine','showWidgets']);
 for(const [key,min,max] of [['blur',0,20],['shade',0,70],['iconSize',44,84],['gap',12,48]] as const)if(!Number.isFinite(s[key])||s[key]<min||s[key]>max)throw Error('设置值超出范围');
 for(const key of ['showSeconds','newWindow','showWidgets'] as const)if(typeof s[key]!=='boolean')throw Error('设置开关无效');
 return d;
}
/** 在分组之间移动图标，目标为空时追加；不丢失任何原图标。 */
export function moveItem(d:Desktop,itemId:string,groupId:string,beforeId?:string):void {const target=d.groups.find(g=>g.id===groupId);const source=d.groups.find(g=>g.items.some(x=>x.id===itemId));if(!target||!source||itemId===beforeId)return;const index=source.items.findIndex(x=>x.id===itemId);const [item]=source.items.splice(index,1);const before=target.items.findIndex(x=>x.id===beforeId);target.items.splice(before<0?target.items.length:before,0,item);}
/** 搜索请求仅包含用户主动提交的文本。 */
export function searchUrl(query:string,engine:Settings['engine']):string {const base={bing:'https://www.bing.com/search?q=',baidu:'https://www.baidu.com/s?wd=',google:'https://www.google.com/search?q='};return base[engine]+encodeURIComponent(query.trim());}
