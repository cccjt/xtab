import { createApp } from 'vue'
import App from './App.vue'
import './style.css'
import './native.css'
import { isExtension, watchComponentUpdateNetwork } from './bridge'
import { bindUpdatePageLifecycle } from './component-updates/page-lifecycle'
import { startMediaUpdates } from './media-manifest'
import { installStartupScreen } from './startup-screen'
// 在 Vue 创建壁纸前监听首帧，避免本地缓存命中时错过完成事件。
const disposeStartup = installStartupScreen()
createApp(App).mount('#app')
// 首屏之后复用轻量 init 通知，只有资源版本变化才读取索引。
const stopMediaUpdates = isExtension ? startMediaUpdates() : () => {}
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
    disposeStartup()
    stopMediaUpdates()
    void disposeUpdates()
  })
