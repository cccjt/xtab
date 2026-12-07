import {s as ref,b as watch,v as unmounted} from './vendor-vue-QiEyXJYV.js?v=mxcycc4l';
import {i as grid} from './globStorageState-Ci2MglOw.js?v=mxcycc4l';
import {folderDialogLayout} from './icon-size.js?v=mxcycc4l';

/** 跟随文件夹实际内容区变化，组件使用独立跨度而非统一单格。 */
export function useFolderLayout(root){
 const width=ref(720);let observer;
 watch(root,el=>{
  observer?.disconnect();if(!el)return;
  observer=new ResizeObserver(entries=>{width.value=entries[0].contentRect.width;});observer.observe(el);
 });
 unmounted(()=>observer?.disconnect());
 return size=>folderDialogLayout(size,grid.value,width.value);
}
