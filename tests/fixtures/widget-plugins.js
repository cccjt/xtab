import { parsePluginPackage, readPluginPackage, inlinePluginAssets, bytesToDataUrl, bytesToBase64 } from '../../native/plugin-package.js'
import { createScriptHost } from '../../native/script-host.js'
import { scriptMetadata, scriptMessage } from '../../native/script-model.js'
import { scriptNetwork } from '../../src/script-network.ts'

const names = { weather: '天气', calendar: '日历', news: '新闻', notes: '备忘录' }
const $ = id => document.getElementById(id)
let frame, host, run, generation = 0
const params = new URLSearchParams(location.search)
$('kind').value = Object.hasOwn(names, params.get('plugin')) ? params.get('plugin') : 'weather'

/** 验收存储单独命名，绝不访问真实桌面或登录账号。 */
async function service(name, input) {
  const key = 'zip-plugin-qa:' + (input.component || input.id)
  if (name === 'scriptFetch') {
    if ($('offline').checked && input.action !== 'abort') throw Error('验收模拟：网络不可用')
    return scriptNetwork(input)
  }
  if (name === 'scriptSchedule') {
    if (input.action === 'get') return JSON.parse(localStorage.getItem(key) || 'null')
    if (input.action === 'set') { localStorage.setItem(key, JSON.stringify(input.value)); return }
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
  throw Error('验收宿主不支持：' + name)
}
window.__XTAB_SERVICE = service
function error(value) { $('errors').textContent += String(value?.message || value) + '\n' }
function send(message) { frame?.contentWindow?.postMessage({ run, ...message }, '*') }
/** 同一沙箱切换视图，验证没有重复初始化或数据重置。 */
function view(value) {
  if (!frame) return
  frame.style.width = value === 'card' ? ($('kind').value === 'calendar' || $('kind').value === 'notes' ? '180px' : '370px') : 'min(100%, 1000px)'
  frame.style.height = value === 'card' ? '180px' : '640px'
  send({ type: 'xtab-script:view', view: value })
}
/** 直接读取实际交付 ZIP，使用正式解析、内联和隔离 runner，而不是源码预览。 */
async function load() {
  const current = ++generation, id = $('kind').value
  send({ type: 'xtab-script:dispose' }); host?.stop(); frame?.remove(); host = undefined
  $('errors').textContent = ''; $('events').textContent = ''; $('status').textContent = '正在读取 ZIP…'
  try {
    const response = await fetch('/' + encodeURIComponent(names[id]) + '.zip')
    if (!response.ok) throw Error('ZIP 未随仓库交付，请先运行 node tools/build-widget-plugins.mjs')
    const bytes = await response.arrayBuffer(), parsed = await parsePluginPackage(bytes)
    const file = await readPluginPackage({ name: names[id] + '.zip', arrayBuffer: async () => bytes })
    if (current !== generation) return
    const metadata = scriptMetadata(file.source), code = inlinePluginAssets(parsed.files, file.source).code
    run = crypto.randomUUID()
    frame = document.createElement('iframe'); frame.title = names[id] + '插件'; frame.sandbox = 'allow-scripts allow-popups'; frame.src = '/sandbox/widget.html'
    frame.onload = () => {
      if (current !== generation) return
      host = createScriptHost({ component: 'qa-' + id, runId: run, call: service, send, onDetail: view, onError: error, user: () => null,
        readFile({ path, mode }) {
          const content = parsed.files.get(path)
          if (!content) throw Error('缺少包内资源：' + path)
          return mode === 'text' ? new TextDecoder().decode(content) : mode === 'base64' ? bytesToBase64(content) : bytesToDataUrl(path, content)
        },
      })
      send({ type: 'xtab-script:init', code, metadata, preview: false, debug: true, view: 'card', initialData: {} })
      $('status').textContent = `${names[id]}.zip：${parsed.files.size} 个文件；真实隔离沙箱，独立验收存储`
    }
    $('stage').append(frame); view('card')
  } catch (reason) { error(reason) }
}
window.addEventListener('message', async event => {
  if (!frame || !scriptMessage(event, frame.contentWindow, run)) return
  const { type, value } = event.data
  if (type === 'xtab-script:service') {
    const source = frame.contentWindow, replyRun = run
    try { const result = await host.handle(value.id, value.service, value.params || {}); source.postMessage({ run: replyRun, type: 'xtab-script:serviceResult', id: value.id, value: result }, '*') }
    catch (reason) { source.postMessage({ run: replyRun, type: 'xtab-script:serviceResult', id: value.id, error: reason.message, errorName: reason.name }, '*') }
  } else if (type === 'xtab-script:pollResult') host.result(value)
  else if (type === 'xtab-script:cancel') host.cancel(value.id)
  else if (type === 'xtab-script:error') error(value)
  else if (type === 'xtab-script:open') $('events').textContent = '已验证打开链接：' + (value && value.url ? value.url : value)
})
$('load').onclick = load
$('kind').onchange = load
$('card').onclick = () => view('card')
$('detail').onclick = () => view('detail')
$('narrow').onclick = () => { view('card'); frame.style.width = '140px'; frame.style.height = '140px' }
$('wide').onclick = () => { view('detail'); frame.style.width = 'min(100%, 1200px)' }
window.addEventListener('pagehide', () => { send({ type: 'xtab-script:dispose' }); host?.stop() })
void load()
