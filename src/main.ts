import {createApp} from 'vue';
import App from './App.vue';
import './style.css';
import './native.css';
createApp(App).mount('#app');
// 输出当前包的构建标识，方便刷新后确认是否加载了新版本。
console.log('[xTab] 构建版本:',__XTAB_BUILD__);
