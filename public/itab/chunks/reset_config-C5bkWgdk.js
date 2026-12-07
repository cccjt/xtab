import {s as activate,j as save,b as navState,a as baseState} from './globStorageState-Ci2MglOw.js?v=searchfix20261207';
const nav=navState(),base=baseState();
// 显式重置才读取服务端默认值；成功前不修改当前配置，错误由宿主展示。
async function reset(kind){
 try{
  const defaults=await window.__XTAB_SERVICE('defaults');
  if(kind==='icon'){nav.value=structuredClone(defaults.navConfig);activate(nav.value[0]?.id||'home');save();}
  else base.value=structuredClone(defaults.baseConfig);
 }catch{/* 宿主已展示失败原因，保留当前桌面。 */}
}
export {reset as R};
