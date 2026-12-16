import { validateWidgetRuntimeCommand, type WidgetRuntimePort } from './widget-runtime-protocol'

const MESSAGE = 'xtab:widget-runtime'

/** 消息广播前校验精确页面地址；chrome://newtab 必须由扩展上下文证明归属。 */
export function createWidgetRuntimeBridge(browser: any): WidgetRuntimePort {
  const isDesktop = (url: unknown) => {
    try {
      const actual = new URL(String(url)),
        expected = new URL(browser.runtime.getURL('newtab.html'))
      return actual.protocol === expected.protocol && actual.host === expected.host && actual.pathname === expected.pathname
    } catch {
      return false
    }
  }
  return async (method, params) => {
    validateWidgetRuntimeCommand(method, params, 'extension')
    const tabId = params.tabId as number
    const tab = await browser.tabs.get(tabId)
    let valid = isDesktop(tab.url)
    if (!valid && browser.runtime.getContexts) {
      const contexts = await browser.runtime.getContexts({ contextTypes: ['TAB'] })
      valid = contexts.some((item: any) => item.tabId === tabId && isDesktop(item.documentUrl))
    }
    if (!valid) throw Error('目标标签页不是当前扩展的 xTab 桌面')
    const requestId = crypto.randomUUID()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const response: any = await Promise.race([
        browser.runtime.sendMessage({ type: MESSAGE, tabId, requestId, method, params }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('目标 xTab 页面未响应，请刷新后重试')), 5000)
        }),
      ])
      if (response?.tabId !== tabId || response?.requestId !== requestId) throw Error('目标 xTab 页面响应不匹配，请刷新后重试')
      if (!response.ok) throw Error(response.error || '组件运行操作失败')
      if (response.data?.itemId !== params.itemId) throw Error('组件响应不匹配')
      return { ...response.data, tabId }
    } finally {
      clearTimeout(timer)
    }
  }
}

/** 只有目标桌面回应可信后台消息，其他标签页同步返回 false，不争抢响应。 */
export async function installWidgetRuntimeReceiver(browser: any, execute: WidgetRuntimePort): Promise<() => void> {
  const tab = await browser.tabs.getCurrent()
  if (!Number.isSafeInteger(tab?.id)) throw Error('无法读取当前 xTab 标签页')
  const tabId = tab.id
  const listener = (message: any, sender: any, respond: (value: unknown) => void) => {
    if (message?.type !== MESSAGE || message.tabId !== tabId || sender?.id !== browser.runtime.id || sender.tab) return false
    const identity = { tabId, requestId: message.requestId }
    void Promise.resolve()
      .then(() => {
        validateWidgetRuntimeCommand(message.method, message.params, 'extension')
        if (message.params.tabId !== tabId) throw Error('目标页面不匹配')
        return execute(message.method, message.params)
      })
      .then(
        (data) => respond({ ...identity, ok: true, data }),
        (error) => respond({ ...identity, ok: false, error: String(error?.message || error) }),
      )
    return true
  }
  browser.runtime.onMessage.addListener(listener)
  return () => browser.runtime.onMessage.removeListener(listener)
}
