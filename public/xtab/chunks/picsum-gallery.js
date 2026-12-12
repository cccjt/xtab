/** 复用现有壁纸卡片：摄影图库、开源图库与三家混合精选共用一套分页选图逻辑。 */
async function commonsItems(target,size){
 const qs=new URLSearchParams({action:'query',format:'json',origin:'*',generator:'search',gsrsearch:'landscape filetype:bitmap',gsrnamespace:'6',gsrlimit:String(size),gsroffset:String((target-1)*size),prop:'imageinfo',iiprop:'url|size|mime',iiurlwidth:'480'});
 const response=await fetch('https://commons.wikimedia.org/w/api.php?'+qs,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw Error('开源图库暂不可用');
 const data=await response.json();
 const items=Object.values(data?.query?.pages||{}).map(entry=>{
  const info=(entry.imageinfo||[])[0],raw=String(info?.url||'');
  if(!info||!String(info.mime||'').startsWith('image/')||!raw.startsWith('https://upload.wikimedia.org/'))return null;
  const thumb=String(info.thumburl||raw).replace('http:','https:');
  const pos=thumb.indexOf('px-'),full=pos>0?thumb.slice(0,thumb.lastIndexOf('/',pos))+'/1280px-'+thumb.slice(pos+3):raw;
  return {_id:'commons-'+entry.pageid,raw:full,thumb,name:String(entry.title||'').replace('File:',''),type:1,label:'开源'};
 }).filter(Boolean);
 return {items,hasMore:items.length===size};
}
function serviceItems(result,prefix,label){
 const rows=result?.status==='ok'&&Array.isArray(result.data)?result.data:[];
 return rows.map(row=>({...row,_id:prefix+'-'+(row._id||row.id||Math.random().toString(36).slice(2)),raw:String(row.raw||row.url||''),thumb:String(row.thumb||row.raw||row.url||''),name:String(row.name||row.title||'壁纸'),type:1,label})).filter(row=>row.raw&&row.thumb);
}
export function createPicsumGallery({ref,h},Card,options={}){
 return {name:'PicsumGallery',setup(){
  const rows=ref([]),page=ref(1),hasMore=ref(false),loading=ref(false),error=ref('');let wanted=1;
  // 翻页失败保留原列表和页码，重试仍请求失败的目标页。
  async function load(target){
   if(loading.value)return;wanted=target;loading.value=true;error.value='';
   try{
    let result;
    if(options.mixed){
     const size=8,[bing,wallhaven,commons]=await Promise.allSettled([
      target===1?window.__XTAB_SERVICE('wallpaper',{action:'bing',page:1,size}):Promise.resolve({status:'ok',data:[]}),
      window.__XTAB_SERVICE('wallpaper',{action:'wallhaven',page:target,size,category:'',sort:'toplist'}).catch(()=>Promise.resolve(globalThis.__XTAB_WALLHAVEN||{status:'unavailable',data:[],count:0,message:'Wallhaven 数据源暂不可用'})),
      commonsItems(target,size)
     ]);
     const groups=[
      serviceItems(bing.status==='fulfilled'?bing.value:null,'bing','必应'),
      commons.status==='fulfilled'?commons.value.items:[],
      serviceItems(wallhaven.status==='fulfilled'?wallhaven.value:null,'wallhaven','Wallhaven')
     ];
     const data=[];
     for(let index=0;index<Math.max(...groups.map(group=>group.length));index++)for(const group of groups)if(group[index])data.push(group[index]);
     result={status:data.length?'ok':'unavailable',data,hasMore:data.length>0&&(groups[2].length===size||(commons.status==='fulfilled'&&commons.value.hasMore))};
    }else if(options.direct){
     const commons=await commonsItems(target,24);
     result={status:'ok',data:commons.items,hasMore:commons.hasMore};
    }else{
     result=await window.__XTAB_SERVICE('wallpaper',{action:'picsum',page:target,size:24});
    }
    if(result?.status!=='ok'||!Array.isArray(result.data))throw Error('壁纸加载失败，请重试');
    rows.value=result.data;page.value=target;hasMore.value=!!result.hasMore;
   }catch(e){error.value=e.message||'加载失败，请重试';}finally{loading.value=false;}
  }
  void load(1);
  return ()=>h('section',{class:'picsum-gallery','aria-label':'壁纸图库'},[
   error.value?h('div',{class:'picsum-gallery-error',role:'alert'},[h('span',null,error.value),h('button',{type:'button',onClick:()=>load(wanted)},'重试')]):null,
   h('div',{class:'picsum-gallery-grid','aria-busy':loading.value},rows.value.map(row=>h('div',{key:row._id,class:'picsum-gallery-item'},[
    h(Card,{class:'d-paper-image',data:row,type:'1',src:row.raw,thumb:row.thumb,source:'picsum',name:row.name,height:'120px'}),
    options.mixed&&row.label?h('span',{class:'picsum-gallery-source'},row.label):null,
    h('span',{class:'picsum-gallery-author',title:row.name},row.name)
   ]))),
   !rows.value.length?h('p',{class:'d-sub',role:'status'},loading.value?'正在加载壁纸…':error.value?'':'没有更多图片'):null,
   h('footer',{class:'picsum-gallery-pages'},[
    h('button',{type:'button',disabled:loading.value||page.value===1,onClick:()=>load(page.value-1)},'上一页'),
    h('span',{'aria-live':'polite'},loading.value?'加载中…':`第 ${page.value} 页`),
    h('button',{type:'button',disabled:loading.value||!hasMore.value,onClick:()=>load(page.value+1)},'下一页')
   ])
  ]);
 }};
}
