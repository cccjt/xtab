import {b as watch} from './vendor-vue-QiEyXJYV.js?v=layoutfix20261207';

// 兼容旧模块导出，订阅入口统一进入宿主账号面板，不加载第三方支付。
export const D = '', a = '';
export const V = {render(){return null;}};
export const S = {
 props:['modelValue','type'],emits:['update:modelValue','change'],
 setup(props,{emit}) {
  watch(()=>props.modelValue, visible=>{
   if (!visible) return;
   window.__XTAB_OPEN?.('account');
   emit('update:modelValue',false);
  }, {immediate:true});
  return ()=>null;
 },
};
