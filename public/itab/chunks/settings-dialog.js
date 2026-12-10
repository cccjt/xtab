import {ae as defineAsyncComponent} from './vendor-vue-QiEyXJYV.js?v=v1116';
import {_ as preload} from './preload-helper-Bj79fh9f.js?v=v1116';

// 复用原有焦点管理和显式关闭方法，仅设置弹窗禁用 Esc 与遮罩关闭。
export default defineAsyncComponent(()=>preload(
 ()=>import('./el-dialog-D_f4hPkS.js?v=v1116').then(({E:Dialog})=>({
  ...Dialog,
  props:{...Dialog.props,
   closeOnClickModal:{type:Boolean,default:false},
   closeOnPressEscape:{type:Boolean,default:false}
  }
 })),
 ['assets/el-dialog-DdHdkgt4.css']
));
