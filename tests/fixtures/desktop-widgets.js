import { createApp, h, ref } from 'vue'
import DesktopShell from '../../src/desktop/DesktopShell.vue'
import { createDesktop } from '../../src/native-model'
import { readPluginPackage } from '../../native/plugin-package.js'
import { savePluginPackage } from '../../native/plugin-package-store.js'
import { scriptNetwork } from '../../src/script-network'
import '../../src/style.css'

const names = { weather: '天气', calendar: '日历', news: '新闻', notes: '备忘录' }
const imported = []
// 验收独立命名空间：实际 ZIP 解析、持久缓存和真实桌面，不读取用户的桌面或账号。
for (const [id, name] of Object.entries(names)) {
  const bytes = await fetch('/' + encodeURIComponent(name) + '.zip').then(response => response.arrayBuffer())
  const meta = await readPluginPackage({ name: name + '.zip', arrayBuffer: async () => bytes })
  const key = 'desktop-zip-qa-' + id
  await savePluginPackage(key, bytes, { version: meta.version })
  imported.push({ ...meta, id: key, local: true, hasPackage: true })
}

/** 测试宿主只持久化独立键；网络沿用正式服务，便于核验真实错误状态。 */
async function service(name, input = {}) {
  const key = 'desktop-zip-qa:' + (input.component || input.id)
  if (name === 'plugin') return { list: input.action === 'mine' ? imported : [] }
  if (name === 'pagePlugin') return { plugins: [] }
  if (name === 'scriptFetch') return scriptNetwork(input)
  if (name === 'scriptSchedule') {
    if (input.action === 'get') return JSON.parse(localStorage.getItem(key) || 'null')
    if (input.action === 'set') localStorage.setItem(key, JSON.stringify(input.value))
    return
  }
  if (name === 'scriptStorage') {
    const values = JSON.parse(localStorage.getItem(key) || '{}')
    if (input.action === 'seed') return
    if (input.action === 'poll') return { target: 'local', values }
    if (input.action === 'get') return values[input.key] ?? null
    if (input.action === 'keys') return Object.keys(values)
    if (input.action === 'set') values[input.key] = input.value
    if (input.action === 'remove') delete values[input.key]
    localStorage.setItem(key, JSON.stringify(values))
    return { target: 'local' }
  }
  throw Error('验收不支持此服务：' + name)
}
window.__XTAB_SERVICE = service
const desktop = createDesktop()
desktop.baseConfig.wallpaper = { type: 3, color: '#eef1f5' }
desktop.baseConfig.layout = { view: 'widget', yiyan: false }
desktop.navConfig[0].children = imported.map(item => ({
  id: item.id, type: 'component', component: 'xtabScript', name: item.name, size: item.size,
  config: { sourceScript: item.source, scriptEnabled: true, scriptStorage: {}, scriptData: {}, pluginId: item.id, pluginVersion: item.version, pluginPackage: true },
}))
desktop.storage.menuActiveId = desktop.navConfig[0].id
const state = ref(desktop)
createApp({ render: () => h(DesktopShell, { desktop: state.value, defaults: desktop, namespace: 'desktop-zip-qa', service, onChange: value => { state.value = value } }) }).mount('#fixture')
