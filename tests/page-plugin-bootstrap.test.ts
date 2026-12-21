import { expect, it } from 'vitest'
import vm from 'node:vm'
import { buildPagePluginCode } from '../src/page-plugins/bootstrap'

const plugin = {
  id: 'p1',
  name: '测试插件',
  version: '1.0.0',
  description: '演示',
  matches: ['https://a.test/*'],
  excludes: [],
  runAt: 'document_idle' as const,
  source: '',
}

it('网页插件明确拒绝内置播放器库，不发出下载或媒体请求', async () => {
  const runtime = run(`GM_loadLibrary('player').catch(error=>{globalThis.__libraryError=error.message;});`)
  await Promise.resolve()
  expect(runtime.context.__libraryError).toMatch(/网页插件.*播放器/)
  expect(runtime.sent).toHaveLength(0)
})

it('网页插件 GM_cloudStorage 始终读写配置并响应和取消配置通知', () => {
  const runtime = run(`
    globalThis.__changes = [];
    globalThis.__off = GM_cloudStorage.onChange(event => globalThis.__changes.push(event));
    void GM_cloudStorage.getItem('preferences');
    void GM_cloudStorage.setItem('preferences', { theme: 'dark' });
    void GM_cloudStorage.keys();
    void GM_cloudStorage.removeItem('preferences');
  `)
  expect(runtime.sent.map((message) => message.payload)).toEqual([
    { kind: 'config', action: 'get', key: 'preferences' },
    { kind: 'config', action: 'set', key: 'preferences', value: { theme: 'dark' } },
    { kind: 'config', action: 'keys' },
    { kind: 'config', action: 'remove', key: 'preferences' },
  ])
  expect(runtime.context.__changes).toEqual([])
  runtime.listeners[0]!({ type: 'storageChange', kind: 'config', event: { key: 'preferences', remote: false } })
  expect(runtime.context.__changes).toEqual([{ key: 'preferences', remote: false }])
  runtime.context.__off()
  runtime.listeners[0]!({ type: 'storageChange', kind: 'config', event: { key: null, remote: true } })
  expect(runtime.context.__changes).toHaveLength(1)
})

it('网页插件 GM_getLocation 只发送宿主定位消息', async () => {
  const runtime = run('GM_getLocation().then(value=>{globalThis.__location=value;});')
  const message = runtime.sent.find((item) => item.type === 'location')
  expect(message).toBeDefined()
  runtime.listeners[0]!({ id: message.id, ok: true, data: { status: 'unavailable', city: null } })
  await Promise.resolve()
  expect(runtime.context.__location).toEqual({ status: 'unavailable', city: null })
})

/** 在独立上下文里执行生成代码，模拟 USER_SCRIPT 世界的宿主端口。 */
function run(source: string) {
  const sent: any[] = []
  const listeners: Array<(message: any) => void> = []
  const styles: any[] = []
  const port = {
    postMessage(message: any) {
      sent.push(message)
    },
    onMessage: { addListener: (fn: (message: any) => void) => listeners.push(fn) },
    onDisconnect: { addListener() {} },
    disconnect() {},
  }
  const context = vm.createContext({
    chrome: { runtime: { connect: () => port } },
    console,
    location: { href: 'https://a.test/page' },
    document: {
      head: { append: (node: any) => styles.push(node) },
      documentElement: { append() {} },
      createElement: () => ({ textContent: '' }),
    },
    addEventListener() {},
    setTimeout,
    clearTimeout,
  })
  vm.runInContext(buildPagePluginCode({ ...plugin, source }), context)
  return { context: context as any, sent, listeners, styles }
}

it('生成的代码把源码包进函数作用域，并注入 GM 对象而不是使用 eval', () => {
  const code = buildPagePluginCode({ ...plugin, source: 'GM_addStyle("body{color:red}");' })
  expect(code).toContain('GM_info')
  expect(code).toContain('GM_registerMenuCommand')
  expect(code).toContain('body{color:red}')
  expect(code).not.toContain('eval(')
  expect(code).not.toContain('new Function')
})

it('运行时可读取 GM_info、添加样式，异常会回传宿主', () => {
  const ok = run('globalThis.__name = GM_info.name; GM_addStyle("a{}");')
  expect(ok.context.__name).toBe('测试插件')
  expect(ok.styles).toHaveLength(1)
  expect(ok.sent).toEqual([])
  const failed = run('throw new Error("运行失败")')
  expect(failed.sent[0]).toMatchObject({ type: 'error', message: '运行失败' })
})

it('菜单注册后由宿主命令触发，插件之间互不影响', () => {
  const { context, sent, listeners } = run('GM_registerMenuCommand("打招呼", () => { globalThis.__clicked = true });')
  const menu = sent.find((item) => item.type === 'menu')
  expect(menu.payload).toMatchObject({ label: '打招呼' })
  listeners[0]!({ type: 'command', command: menu.payload.command })
  expect(context.__clicked).toBe(true)
  // 未注册的命令不执行任何回调。
  listeners[0]!({ type: 'command', command: 999 })
  expect(context.__clicked).toBe(true)
})

it('设置控件元数据传给宿主，选中的值送回组件回调', () => {
  const { context, sent, listeners } = run(
    'GM_registerMenuCommand("宽度", value => { globalThis.__value=value }, {type:"number",value:360,min:200,max:800});',
  )
  const menu = sent.find((item) => item.type === 'menu')
  expect(menu.payload.control).toMatchObject({ type: 'number', value: 360 })
  listeners[0]!({ type: 'command', command: menu.payload.command, value: 420 })
  expect(context.__value).toBe(420)
})
