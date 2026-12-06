import {ae as defineAsyncComponent} from './vendor-vue-QiEyXJYV.js?v=mxbrxtzx';
import {_ as preload} from './preload-helper-Bj79fh9f.js?v=mxbrxtzx';

// 复用原有弹窗的焦点管理、Esc 和遮罩关闭行为，加载完成后再展示设置。
export default defineAsyncComponent(()=>preload(
 ()=>import('./el-dialog-D_f4hPkS.js?v=mxbrxtzx').then(module=>module.E),
 ['assets/el-dialog-DdHdkgt4.css?v=mxbrxtzx']
));
