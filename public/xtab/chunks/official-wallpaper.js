/** 复用当前官方壁纸维护界面；依赖由参考包注入，避免引入第二份 Vue 或状态实例。 */
export function createOfficialWallpaper({Q,f,Ie,ne,ie,h,y,w,D,L,x,ke,C,lo,$}){
 const qo={class:"w-full h-full flex flex-col overflow-hidden"};
 const Yo={class:"f13 d-elip mb5 d-pointer sort-ul",style:{width:"80%","line-height":"16px"}};
 return Q({__name:"video",setup(e){
 const o=f(null),a=f({page:1,size:16,sortKey:"updateTime"}),A=f(false);let U=false;
 // 选图沿用原有使用回调，实际壁纸设置仍由共享卡片处理。
 function l(e){((e={})=>{Ie.get("/wallpaper/video/use",{params:e})})({_id:e._id})}
 // 排序切换复用原列表刷新协议，不改变分页状态的归属。
 function r(e){a.value.sortKey=e,o.value.reload(!0)}
 // 维护权限只决定管理入口是否渲染；接口失败按普通用户处理，不阻塞列表
 try{window.__XTAB_SERVICE('wallpaper',{action:'officialPermission'}).then(v=>{A.value=!!(v&&v.admin);},()=>{A.value=false;});}catch{A.value=false;}
 // 先选视频再补选封面，封面可取消；上传中忽略重复点击
 function u(){
  if(U)return;
  const pick=document.createElement('input');pick.type='file';pick.accept='video/mp4';
  pick.onchange=()=>{
   const file=pick.files&&pick.files[0];if(!file)return;
   const cover=document.createElement('input');cover.type='file';cover.accept='image/jpeg,image/png,image/webp';
   cover.onchange=()=>{
    U=true;
    window.__XTAB_UPLOAD(file,{kind:'official',name:file.name.replace(/\.mp4$/i,''),cover:cover.files&&cover.files[0]||null})
     .then(()=>{U=false;o.value&&o.value.reload(!0);},err=>{U=false;ne(String(err&&err.message||err).slice(0,120),'error');});
   };
   cover.click();
  };
  pick.click();
 }
 // 删除需要二次确认，成功后刷新列表
 function d(row){
  ie.confirm('删除后无法恢复，确定删除「'+(row.name||'官方壁纸')+'」？','提示',{type:'warning'}).then(()=>{
   window.__XTAB_SERVICE('wallpaper',{action:'officialDelete',id:row._id})
    .then(()=>{o.value&&o.value.reload(!0);},err=>{ne(String(err&&err.message||err).slice(0,120),'error');});
  }).catch(()=>{});
 }
 // 异步权限改变时，条件分支必须建立 Vue block，才能进入优化模板的更新列表。
 return(e,t)=>(h(),y("div",qo,[
  w("p",Yo,[
   w("span",{class:D([{active:"updateTime"===a.value.sortKey},"mr10"]),onClick:t[0]||(t[0]=e=>r("updateTime"))},"最新",2),
   w("span",{class:D({active:"useTotal"===a.value.sortKey}),onClick:t[1]||(t[1]=e=>r("useTotal"))},"最热",2),
   A.value?(h(),y("span",{key:2,style:{float:"right",cursor:"pointer",color:"var(--primary-color)"},onClick:u},"上传壁纸")):L("",!0)
  ]),
  x(ke,{ref_key:"widgetListRef",ref:o,url:"/wallpaper/video/list","custom-class":"d-paper-ul",params:a.value},{default:C(({row:e})=>[
   w("div",{class:"official-cell",style:{position:"relative"}},[
    x(lo,{onSelect:o=>l(e),class:"d-paper-image",type:"2",data:e,src:e.url,source:"video",height:"120px",thumb:e.thumb},null,8,["onSelect","data","src","thumb"]),
    A.value?(h(),y("span",{key:0,style:{position:"absolute",top:"4px",right:"4px",zIndex:10,cursor:"pointer",background:"rgba(0,0,0,.55)",color:"#fff",borderRadius:"4px",padding:"0 6px",fontSize:"12px",lineHeight:"18px"},onClick:ev=>{ev.stopPropagation();d(e);}},"删除",8,["onClick"])):L("",!0),
    w("span",{key:1,style:{position:"absolute",left:"4px",bottom:"4px",zIndex:10,background:"rgba(0,0,0,.5)",color:"#fff",borderRadius:"4px",padding:"0 5px",fontSize:"11px",lineHeight:"16px"}},$(String(e.createTime||"").slice(0,10)),1)
   ])
  ]),_:1},8,["params"])
 ]))
}},[["__scopeId","data-v-ad922bee"]]);
}
