import type {Desktop} from '../../src/model';

/** v1 旧版桌面仅用于验证迁移，不再作为产品默认数据内置。 */
export function legacyDesktop():Desktop {
 const link=(id:string,name:string,url:string,color:string,glyph:string)=>({id,kind:'link' as const,name,url,color,glyph});
 return {schemaVersion:1,groups:[{id:'home',name:'我的主页',icon:'home',items:[
  link('bilibili','哔哩哔哩','https://www.bilibili.com','#f47ba5','哔'),
  link('github','GitHub','https://github.com','#24292f','GH'),
  link('zhihu','知乎','https://www.zhihu.com','#2586fb','知')
 ]},{id:'work',name:'工作空间',icon:'work',items:[link('gitee','Gitee','https://gitee.com','#c71d23','G')]}],
 widgets:[
  {id:'calendar',kind:'calendar',title:'日历',size:'normal'},
  {id:'note',kind:'note',title:'随手记',text:'旧版便签正文',size:'normal'},
  {id:'todo',kind:'todo',title:'今日待办',todos:[{id:'t1',text:'迁移待办',done:false}],size:'wide'}
 ],
 settings:{wallpaper:'alpine',blur:0,shade:18,iconSize:60,gap:28,showSeconds:false,newWindow:true,engine:'bing',showWidgets:true}};
}
