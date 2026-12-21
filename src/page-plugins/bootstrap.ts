/** 生成注入到 USER_SCRIPT 世界的代码：运行时 + 插件源码，作用域互相隔离。 */
import type { PageRunAt } from './match'
import type { MenuControl } from './menu'

export interface BootstrapPlugin {
  id: string
  name: string
  version: string
  description: string
  matches: string[]
  excludes: string[]
  runAt: PageRunAt
  source: string
}

interface RuntimeMeta {
  id: string
  name: string
  version: string
  description: string
  matches: string[]
  runAt: PageRunAt
}

/** 运行时保持自包含：函数会被序列化后注入，不能引用外部变量或类型。 */
function pagePluginRuntime(meta: RuntimeMeta) {
  const commands = new Map<number, (value?: unknown) => unknown>()
  const disposers = new Set<() => void>()
  const storageListeners = new Map<string, Set<(event: unknown) => void>>()
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  const scope = globalThis as unknown as Record<string, any>
  let port: any = null
  let sequence = 0
  let commandId = 0

  /** 运行错误同步给宿主，浮动球据此显示红点与错误摘要。 */
  function report(error: any) {
    const message = String((error && error.message) || error || '脚本运行失败')
    try {
      if (port)
        port.postMessage({ type: 'error', message: message.slice(0, 500), stack: String((error && error.stack) || '').slice(0, 2000) })
    } catch {
      /* 宿主已断开时只保留控制台输出。 */
    }
    try {
      console.error('[xTab]', meta.name, error)
    } catch {
      /* 控制台不可用不影响页面。 */
    }
  }

  function connect() {
    const runtime = scope.chrome && scope.chrome.runtime
    if (!runtime || typeof runtime.connect !== 'function') return null
    try {
      const next = runtime.connect({ name: 'xtab-page-plugin:' + meta.id })
      next.onMessage.addListener((message: any) => {
        if (!message || typeof message !== 'object') return
        if (message.type === 'storageChange') {
          for (const listener of storageListeners.get(message.kind) ?? []) {
            try {
              listener(message.event)
            } catch (error) {
              report(error)
            }
          }
          return
        }
        if (typeof message.id === 'number' && pending.has(message.id)) {
          const task = pending.get(message.id)!
          pending.delete(message.id)
          if (message.ok) task.resolve(message.data)
          else task.reject(Error(String(message.error || '宿主调用失败')))
          return
        }
        if (message.type === 'command') {
          const run = commands.get(Number(message.command))
          if (!run) return
          try {
            void Promise.resolve(run(message.value)).catch(report)
          } catch (error) {
            report(error)
          }
        }
        if (message.type === 'dispose') dispose()
      })
      return next
    } catch {
      return null
    }
  }

  function request(type: string, payload?: unknown): Promise<any> {
    if (!port) return Promise.reject(Error('xTab 宿主不可用，请刷新页面后重试'))
    const id = ++sequence
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      try {
        port.postMessage({ id, type, payload })
      } catch (error) {
        pending.delete(id)
        reject(error as Error)
      }
    })
  }

  function dispose() {
    for (const callback of Array.from(disposers)) {
      try {
        callback()
      } catch (error) {
        report(error)
      }
    }
    disposers.clear()
    storageListeners.clear()
    try {
      if (port) port.disconnect()
    } catch {
      /* 端口可能已断开。 */
    }
    port = null
  }

  port = connect()

  if (typeof scope.addEventListener === 'function') {
    scope.addEventListener('error', (event: any) => report((event && (event.error || event.message)) || '脚本运行失败'))
    scope.addEventListener('unhandledrejection', (event: any) => report((event && event.reason) || '未处理的异步错误'))
    scope.addEventListener('pagehide', dispose)
  }

  /** 配置与本地业务数据使用隔离通道；配置调用不随登录状态切换。 */
  function storage(kind: 'local' | 'config') {
    return {
      getItem: (key: unknown) => request('storage', { kind, action: 'get', key: String(key) }),
      setItem: (key: unknown, value: unknown) => request('storage', { kind, action: 'set', key: String(key), value }),
      removeItem: (key: unknown) => request('storage', { kind, action: 'remove', key: String(key) }),
      keys: () => request('storage', { kind, action: 'keys' }),
      onChange(callback: (event: unknown) => void) {
        if (typeof callback !== 'function') throw Error('监听必须是函数')
        const listeners = storageListeners.get(kind) ?? new Set()
        storageListeners.set(kind, listeners)
        listeners.add(callback)
        return () => {
          listeners.delete(callback)
        }
      },
    }
  }

  /** 只传递可结构化克隆的请求字段，二进制正文与连接对象不支持。 */
  function requestOptions(options: any) {
    if (!options || typeof options !== 'object') return {}
    const result: Record<string, unknown> = {}
    if (typeof options.method === 'string') result.method = options.method
    if (options.headers && typeof options.headers === 'object')
      result.headers = Array.isArray(options.headers)
        ? options.headers.map((entry: any[]) => [String(entry[0]), String(entry[1])])
        : options.headers
    if (typeof options.body === 'string') result.body = options.body
    if (typeof options.credentials === 'string') result.credentials = options.credentials
    if (typeof options.redirect === 'string') result.redirect = options.redirect
    if (Number.isFinite(options.timeout)) result.timeout = Number(options.timeout)
    return result
  }

  function response(value: any) {
    const text = String((value && value.body) || '')
    return {
      status: Number((value && value.status) || 0),
      statusText: String((value && value.statusText) || ''),
      ok: !!(value && value.ok),
      url: String((value && value.url) || ''),
      headers: (value && value.headers) || {},
      text: () => Promise.resolve(text),
      json: () => Promise.resolve(JSON.parse(text)),
    }
  }

  return {
    report,
    GM_info: {
      name: meta.name,
      version: meta.version,
      description: meta.description,
      matches: meta.matches.slice(),
      runAt: meta.runAt,
      url: typeof scope.location === 'object' ? String(scope.location.href || '') : '',
      pluginId: meta.id,
    },
    GM_addStyle(css: unknown) {
      const node = document.createElement('style')
      node.textContent = String(css)
      ;(document.head || document.documentElement).append(node)
      return node
    },
    GM_log(...args: unknown[]) {
      try {
        console.log('[xTab]', meta.name, ...args)
      } catch {
        /* 控制台不可用。 */
      }
    },
    GM_storage: storage('local'),
    GM_cloudStorage: storage('config'),
    GM_getLocation: () => request('location'),
    GM_fetch: (url: unknown, options?: unknown) => request('fetch', { url: String(url), options: requestOptions(options) }).then(response),
    async GM_loadLibrary(name: unknown): Promise<never> {
      throw Error(name === 'player' ? '网页插件不支持内置播放器库；请在桌面组件、详情或独立页使用' : '网页插件不支持动态加载库')
    },
    GM_openURL: (url: unknown) => request('open', { url: String(url) }).then(() => undefined),
    GM_registerMenuCommand(label: unknown, callback: unknown, control?: MenuControl) {
      if (typeof callback !== 'function') throw Error('菜单回调必须是函数')
      const command = ++commandId
      commands.set(command, callback as (value?: unknown) => unknown)
      // 组件可声明单行下拉设置；选项由宿主校验，回调接收所选值。
      void request('menu', { command, label: String(label).slice(0, 40), control }).catch(report)
      return () => {
        commands.delete(command)
        void request('menuRemove', { command }).catch(() => undefined)
      }
    },
    GM_onDispose(callback: unknown) {
      if (typeof callback !== 'function') throw Error('清理回调必须是函数')
      disposers.add(callback as () => void)
      return () => disposers.delete(callback as () => void)
    },
  }
}

const GM_NAMES = [
  'GM_info',
  'GM_addStyle',
  'GM_storage',
  'GM_cloudStorage',
  'GM_getLocation',
  'GM_fetch',
  'GM_loadLibrary',
  'GM_openURL',
  'GM_registerMenuCommand',
  'GM_onDispose',
  'GM_log',
]

/** 插件源码包进函数作用域，顶层声明不会串到其它插件。 */
export function buildPagePluginCode(plugin: BootstrapPlugin): string {
  const meta = {
    id: plugin.id,
    name: plugin.name,
    version: plugin.version,
    description: plugin.description,
    matches: plugin.matches,
    runAt: plugin.runAt,
  }
  const source = plugin.source.replace(/\r\n/g, '\n')
  return [
    `// xTab 网页插件：${plugin.name}`,
    ';(() => {',
    `const __xtabApi = (${pagePluginRuntime.toString()})(${JSON.stringify(meta)});`,
    'try {',
    `(function (${GM_NAMES.join(', ')}) {`,
    source,
    `}).call(globalThis, ${GM_NAMES.map((name) => '__xtabApi.' + name).join(', ')});`,
    '} catch (error) { __xtabApi.report(error); }',
    '})();',
  ].join('\n')
}
