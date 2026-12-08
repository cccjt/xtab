import {createApp} from 'vue';
import App from './App.vue';
import './style.css';
import './native.css';
import {isExtension,watchComponentUpdateNetwork} from './bridge';
createApp(App).mount('#app');
// 输出当前包的构建标识，方便刷新后确认是否加载了新版本。
console.log('[xTab] 构建版本:',__XTAB_BUILD__);
// 网页实例共享持久化更新状态；扩展页面由后台统一负责 alarm。
let disposeUpdates:()=>void=()=>{};
if(isExtension)disposeUpdates=watchComponentUpdateNetwork();
else void import('./component-updates/scheduler').then(async updates=>{
 await updates.startUpdateScheduler();disposeUpdates=()=>{void updates.stopUpdateScheduler();};
}).catch(()=>undefined);
window.addEventListener('pagehide',()=>disposeUpdates(),{once:true});
if(import.meta.hot)import.meta.hot.dispose(()=>disposeUpdates());
