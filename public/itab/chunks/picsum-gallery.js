/** 复用现有壁纸卡片，按固定图片 ID 分页选择，不提供随机切换。 */
export function createPicsumGallery({ref,h},Card,options={}){
 return {name:'PicsumGallery',setup(){
  const rows=ref([]),page=ref(1),hasMore=ref(false),loading=ref(false),error=ref('');let wanted=1;
  // 翻页失败保留原列表和页码，重试仍请求失败的目标页。
  async function load(target){
   if(loading.value)return;wanted=target;loading.value=true;error.value='';
   try{
    let result;
    if(options.direct){
     const size=24,qs=new URLSearchParams({action:'query',format:'json',origin:'*',generator:'search',gsrsearch:'landscape filetype:bitmap',gsrnamespace:'6',gsrlimit:String(size),gsroffset:String((target-1)*size),prop:'imageinfo',iiprop:'url|size|mime',iiurlwidth:'480'});
     const response=await fetch('https://commons.wikimedia.org/w/api.php?'+qs,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000)});
     if(!response.ok)throw Error('开源图库暂不可用');
     const data=await response.json();
     const items=Object.values(data?.query?.pages||{}).map(entry=>{
      const info=(entry.imageinfo||[])[0],raw=String(info?.url||'');
      if(!info||!String(info.mime||'').startsWith('image/')||!raw.startsWith('https://upload.wikimedia.org/'))return null;
      const thumb=String(info.thumburl||raw).replace(/^http:/,'https:');
      const pos=thumb.indexOf('px-'),full=pos>0?thumb.slice(0,thumb.lastIndexOf('/',pos))+'/1280px-'+thumb.slice(pos+3):raw;
      return {_id:'commons-'+entry.pageid,raw:full,thumb,name:String(entry.title||'').replace(/^File:/i,''),type:1};
     }).filter(Boolean);
     result={status:'ok',data:items,hasMore:items.length===size};
    }else{
     result=await window.__XTAB_SERVICE('wallpaper',{action:'picsum',page:target,size:24});
    }
    if(result?.status!=='ok'||!Array.isArray(result.data))throw Error(options.direct?'开源图库暂不可用':'摄影图库暂不可用');
    rows.value=result.data;page.value=target;hasMore.value=!!result.hasMore;
   }catch(e){error.value=e.message||'加载失败，请重试';}finally{loading.value=false;}
  }
  void load(1);
  return ()=>h('section',{class:'picsum-gallery','aria-label':'摄影图库'},[
   error.value?h('div',{class:'picsum-gallery-error',role:'alert'},[h('span',null,error.value),h('button',{type:'button',onClick:()=>load(wanted)},'重试')]):null,
   h('div',{class:'picsum-gallery-grid','aria-busy':loading.value},rows.value.map(row=>h('div',{key:row._id,class:'picsum-gallery-item'},[
    h(Card,{class:'d-paper-image',data:row,type:'1',src:row.raw,thumb:row.thumb,source:'picsum',name:row.name,height:'120px'}),
    h('span',{class:'picsum-gallery-author',title:row.name},row.name)
   ]))),
   !rows.value.length?h('p',{class:'d-sub',role:'status'},loading.value?'正在加载摄影作品…':error.value?'':'没有更多图片'):null,
   h('footer',{class:'picsum-gallery-pages'},[
    h('button',{type:'button',disabled:loading.value||page.value===1,onClick:()=>load(page.value-1)},'上一页'),
    h('span',{'aria-live':'polite'},loading.value?'加载中…':`第 ${page.value} 页`),
    h('button',{type:'button',disabled:loading.value||!hasMore.value,onClick:()=>load(page.value+1)},'下一页')
   ])
  ]);
 }};
}
