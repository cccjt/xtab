import {_ as h} from './vendor-vue-QiEyXJYV.js?v=layoutfix20261207';
import {i as grid} from './globStorageState-Ci2MglOw.js?v=layoutfix20261207';
import {_ as TextIcon} from './d-text-icon-Do2nJjph.js?v=layoutfix20261207';
import {folderItemLayout,folderPreviewMetrics,parseSize} from './icon-size.js?v=layoutfix20261207';

/** 固定网格单元让文件夹扩容不放大子图标；仅预览排版，不改写 children 数据。 */
export default {props:{size:String,data:{type:Array,default:()=>[]}},setup(props){
 function open(event,item){
  const {w,h}=parseSize(props.size);if(w===1&&h===1||item.component)return;
  event.stopPropagation();import('./urlTo-B-ZNaSf5.js?v=layoutfix20261207').then(module=>module.default(event,item));
 }
 return ()=>{
  const metrics=folderPreviewMetrics(props.size,grid.value.size),{w,h:rows}=parseSize(props.size),compact=w===1&&rows===1;
  return h('div',{class:['app-item-folder','xtab-folder-preview',compact?'is-compact':'hover'],style:{'--xtab-folder-cell':metrics.cell+'px','--xtab-folder-gap':metrics.gap+'px','--xtab-folder-padding':metrics.padding+'px'}},props.data.map(item=>
   h('li',{key:item.id,style:folderItemLayout(item.size)},[
    h('section',{title:item.name,class:'app-item-folder-section',onClick:event=>open(event,item)},[
     item.component?h(TextIcon,{bgColor:'#496780',text:item.name?.slice(0,2)||'组件'}):item.type==='text'?h(TextIcon,{bgColor:item.backgroundColor,text:item.iconText}):h('img',{class:'app-item-img',src:item.src,draggable:false,style:{'--icon-bg-color':item.backgroundColor,'--icon-fit':item.src&&(item.src.includes('/icons/')||item.src.includes('.cc/tools-icon/'))&&item.backgroundColor?'contain':'cover'}})
    ])
   ])
  ));
 };
}};
