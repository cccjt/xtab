import { createApp, h, ref } from 'vue'
import DesktopShell from '../../src/desktop/DesktopShell.vue'
import { createDesktop } from '../../src/native-model'
import { readPluginPackage } from '../../native/plugin-package.js'
import { savePluginPackage } from '../../native/plugin-package-store.js'
import { scriptNetwork } from '../../src/script-network'
import { sampleWidgetResponse, referenceService } from './widget-sample-data'
import '../../src/style.css'

const names = { weather: '天气', calendar: '日历', news: '新闻', notes: '备忘录' }
const query = new URLSearchParams(location.search)
const imported = []
// 验收独立命名空间：实际 ZIP 解析、持久缓存和真实桌面，不读取用户的桌面或账号。
for (const [id, name] of Object.entries(names)) {
  const response = await fetch('/' + encodeURIComponent(name) + '.zip')
  if (!response.ok) throw Error(`插件 ZIP 未随仓库交付：${name}.zip，请先运行 node tools/build-widget-plugins.mjs`)
  const bytes = await response.arrayBuffer()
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
  if (name === 'scriptFetch') {
    if(query.has('sample')) {
      if(input.action === 'abort')return
      const sample = sampleWidgetResponse(input.url)
      if(sample !== undefined)return {status:200,statusText:'OK',ok:true,url:input.url,redirected:false,type:'basic',headers:{'content-type':'application/json'},body:Array.from(new TextEncoder().encode(JSON.stringify(sample)))}
    }
    return scriptNetwork(input)
  }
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
  id: item.id, type: 'component', component: 'xtabScript', name: item.name, size: query.get('size') || item.size,
  config: { sourceScript: item.source, scriptEnabled: true, scriptStorage: {}, scriptData: {}, pluginId: item.id, pluginVersion: item.version, pluginPackage: true },
}))
desktop.storage.menuActiveId = desktop.navConfig[0].id
const state = ref(desktop)
if (query.has('reference')) {
  // 旧版只读对照使用同一尺寸与独立数据，不加载用户桌面。
  desktop.navConfig[0].children.forEach((item,index) => { item.component = ['weather','calendar','topsearch','notes'][index]; item.config = {} })
  const frame = document.createElement('iframe')
  frame.title = '旧版内置组件对照'
  frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0'
  window.addEventListener('message', async event => {
    if(event.source!==frame.contentWindow || event.origin!==location.origin)return
    const message=event.data
    if(message.type==='xtab:handshake')frame.contentWindow.postMessage({type:'xtab:init',snapshot:desktop,defaults:desktop,key:'widgets-reference-qa',version:0,instance:1},location.origin)
    if(message.type==='xtab:service')frame.contentWindow.postMessage({type:'xtab:serviceResult',id:message.id,instance:1,value:query.has('sample') ? referenceService(message.service,message.params)??null : null},location.origin)
  })
  frame.src='/xtab/index.html'
  document.body.append(frame)
} else createApp({ render: () => h(DesktopShell, { desktop: state.value, defaults: desktop, namespace: 'desktop-zip-qa', service, onChange: value => { state.value = value } }) }).mount('#fixture')
if(query.has('sample')){const banner=document.createElement('aside');banner.textContent='开发验收 · 天气和新闻使用固定样本数据';banner.style.cssText='position:fixed;right:12px;bottom:12px;z-index:99999;padding:6px 10px;border-radius:6px;background:#173b67;color:white;font:12px sans-serif;pointer-events:none';document.body.append(banner)}
