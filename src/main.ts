import { createApp } from 'vue'
import App from './App.vue'
import './style.css'
import './native.css'
import { isExtension, watchComponentUpdateNetwork } from './bridge'
import { bindUpdatePageLifecycle } from './component-updates/page-lifecycle'
createApp(App).mount('#app')
// 输出当前包的构建标识，方便刷新后确认是否加载了新版本。
console.log('[xTab] 构建版本:', __XTAB_BUILD__)
// 网页实例共享持久化更新状态；扩展页面由后台统一负责 alarm。
const disposeUpdates = bindUpdatePageLifecycle(window, async () => {
  if (isExtension) return watchComponentUpdateNetwork()
  const updates = await import('./component-updates/scheduler')
  await updates.startUpdateScheduler()
  return updates.stopUpdateScheduler
})
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    void disposeUpdates()
  })
