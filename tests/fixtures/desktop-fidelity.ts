import { createApp, h } from 'vue'
import DesktopShell from '../../src/desktop/DesktopShell.vue'
import { createDesktop, type Json } from '../../src/native-model'
import '../../src/style.css'

// 独立验收页只使用固定数据，不读取或保存用户桌面，也不请求云端服务。
const desktop = createDesktop()
const query = new URLSearchParams(location.search)
desktop.baseConfig.wallpaper = { type: 1, src: '/media/catalog/000.webp', thumb: '/media/catalog/000.webp', mask: 0, blur: 0 }
desktop.baseConfig.layout = { view: 'widget', yiyan: false }
desktop.baseConfig.time = { ...(desktop.baseConfig.time as object), sec: false }
const icon = (id: string, name: string, size = '1x1'): Record<string, Json> => ({
  id, name, size, type: 'icon', src: '/media/catalog/001.png', url: 'https://example.com', backgroundColor: '#1681ff',
})
desktop.navConfig[0].children = [
  icon('image', '图片图标'),
  { ...icon('text', '文字图标'), type: 'text', iconText: '淘宝' },
  { ...icon('long', '不同宽度文字'), type: 'text', iconText: 'WWW中文' },
  { ...icon('wide', '宽图标', '1x2'), type: 'text', iconText: '宽图标' },
  icon('tall', '高图标', '2x1'),
  { id: 'folder', name: '文件夹', type: 'folder', size: '1x1', children: [icon('child1', '图片'), { ...icon('child2', '文字'), type: 'text', iconText: '字' }] },
  { id: 'folder-wide', name: '大文件夹', type: 'folder', size: '2x4', children: [icon('child3', '图片'), { ...icon('child4', '文字'), type: 'text', iconText: '字' }, icon('child5', '宽图片', '1x2')] },
]
desktop.storage.menuActiveId = desktop.navConfig[0].id
if (query.has('spacing')) desktop.baseConfig.icon = { ...(desktop.baseConfig.icon as object), iconX: 45, iconY: 20 }
if (query.has('dark')) desktop.baseConfig.theme = { ...(desktop.baseConfig.theme as object), mode: 'dark', system: false }
if (query.has('nowrap')) desktop.baseConfig.icon = { ...(desktop.baseConfig.icon as object), autoWrap: false }
if (query.has('sparse')) desktop.baseConfig.icon = { ...(desktop.baseConfig.icon as object), autoSort: false }
if (query.has('simple')) desktop.baseConfig.layout = { view: 'simple', yiyan: false }
if (query.has('hidden-header')) {
  desktop.baseConfig.time = { ...(desktop.baseConfig.time as object), show: false }
  desktop.baseConfig.search = { ...(desktop.baseConfig.search as object), show: false }
}
if (query.has('guide')) desktop.navConfig[0].children.push({ ...icon('guide', '使用指南'), url: 'xtab://guide' })
if (query.has('groups')) desktop.navConfig.push({ id: 'second', name: '音乐', icon: 'music', children: [icon('second-icon', '第二分组')] })
// 滚轮回归需要真实溢出网格，保持数据只存在于验收页。
if (query.has('overflow')) desktop.navConfig[0].children.push(...Array.from({ length: 100 }, (_, index) => icon('overflow-' + index, '滚动图标' + index)))
if (query.has('appearance')) {
  desktop.baseConfig.time = { ...(desktop.baseConfig.time as object), size: 64, fontWeight: 600, month: 'none', lunar: 'none' }
  desktop.baseConfig.sidebar = { ...(desktop.baseConfig.sidebar as object), placement: 'right', opacity: 0.65 }
  desktop.baseConfig.icon = { ...(desktop.baseConfig.icon as object), name: 0, opactiy: 0.65 }
}
if (query.has('reference')) {
  const frame = document.createElement('iframe')
  frame.title = '原版桌面外壳'
  frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0'
  // 只回复验收 iframe 的初始化和无副作用的空服务响应。
  window.addEventListener('message', (event) => {
    if (event.source !== frame.contentWindow || event.origin !== location.origin) return
    const message = event.data
    if (message.type === 'xtab:handshake') frame.contentWindow?.postMessage({ type: 'xtab:init', snapshot: desktop, defaults: desktop, key: 'fidelity-fixture', version: 0, instance: 1 }, location.origin)
    if (message.type === 'xtab:service') frame.contentWindow?.postMessage({ type: 'xtab:serviceResult', id: message.id, instance: 1, result: null }, location.origin)
  })
  frame.src = '/xtab/index.html'
  document.body.append(frame)
} else createApp({ render: () => h(DesktopShell, { desktop, defaults: desktop, namespace: 'fidelity-fixture' }) }).mount('#fixture')
