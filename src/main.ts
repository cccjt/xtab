import { createApp } from 'vue'
import App from './App.vue'
import './style.css'
import './native.css'
import { isExtension, watchComponentUpdateNetwork } from './bridge'
import { bindUpdatePageLifecycle } from './component-updates/page-lifecycle'
import { startMediaUpdates } from './media-manifest'
import { startWallpaperAccessUpdates } from './wallpaper-access'
import { executeWidgetRuntime } from './widget-runtime'
import { installWidgetRuntimeReceiver } from './widget-runtime-bridge'
import { WidgetUI } from './ui'
createApp(App).use(WidgetUI).mount('#app')
// 桌面接收运行控制；后台负责精确选择页面，不需要安装内容脚本。
const runtimeReceiver = isExtension
  ? installWidgetRuntimeReceiver(chrome, executeWidgetRuntime).catch((error) => {
      console.warn('[xTab] 组件调试接收器不可用:', error)
      return () => {}
    })
  : Promise.resolve(() => {})
// 只监听统一 config 的本地版本通知，媒体不再单独发起初始化请求。
const stopMediaUpdates = isExtension ? startMediaUpdates() : () => {}
const stopWallpaperAccess = startWallpaperAccessUpdates()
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
    WidgetUI.dispose()
    void runtimeReceiver.then((stop) => stop())
    stopMediaUpdates()
    stopWallpaperAccess()
    void disposeUpdates()
  })
