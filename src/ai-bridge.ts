import { createAiBridgeClient, type AiBridgeClient } from './ai-client'
import type { AiBridgeState } from './ai-protocol'
import { createAiBrowserTools } from './ai-browser'
import { createWidgetRuntimeBridge } from './widget-runtime-bridge'

/** 后台只保留一个常连客户端；Service Worker 重建时从本地设置恢复。 */
let client: AiBridgeClient | undefined
let started = false

function broadcast(state: AiBridgeState) {
  try {
    const pending = chrome.runtime.sendMessage({ type: 'aiBridge:state', state })
    pending?.catch?.(() => undefined)
  } catch {
    /* 没有打开的扩展页面时忽略。 */
  }
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 找到当前打开的 xTab 桌面标签页；截图需要可见标签页，优先当前激活的那个。 */
async function xTabTab(): Promise<{ tabId: number; windowId: number; active: boolean } | undefined> {
  const runtime = chrome.runtime as unknown as {
    getContexts?: (filter: {
      contextTypes: string[]
      documentUrls?: string[]
    }) => Promise<Array<{ tabId?: number; windowId?: number; documentUrl?: string }>>
  }
  if (runtime.getContexts) {
    try {
      const contexts = await runtime.getContexts({ contextTypes: ['TAB'] })
      const candidates = contexts.filter(
        (item) =>
          Number.isInteger(item.tabId) &&
          (item.tabId || 0) >= 0 &&
          String(item.documentUrl || '').startsWith(chrome.runtime.getURL('newtab.html')),
      )
      if (candidates.length) {
        const tabs = await Promise.all(
          candidates.map(async (item) => {
            try {
              const tab = await chrome.tabs.get(item.tabId as number)
              return { tabId: item.tabId as number, windowId: Number(item.windowId || tab.windowId || 0), active: !!tab.active }
            } catch {
              return undefined
            }
          }),
        )
        const valid = tabs.filter(Boolean) as Array<{ tabId: number; windowId: number; active: boolean }>
        return valid.find((tab) => tab.active) || valid[0]
      }
    } catch {
      /* 旧版浏览器没有 getContexts 或调用失败，退回标签页查询。 */
    }
  }
  try {
    const tabs = await chrome.tabs.query({ url: chrome.runtime.getURL('newtab.html') })
    const first = tabs.find((tab) => tab.active) || tabs[0]
    if (first && Number.isInteger(first.id)) return { tabId: first.id as number, windowId: first.windowId, active: !!first.active }
  } catch {
    /* 扩展页面在部分浏览器无法按 URL 查询。 */
  }
  return undefined
}

/** 截图由页面完成：标签页可见时截取当前窗口，再按组件矩形裁剪。 */
async function captureScreenshot(params: { itemId?: string; groupId?: string }): Promise<unknown> {
  const target = await xTabTab()
  if (!target) throw Error('请先打开 xTab 桌面（新标签页）后再截图')
  let previous: number | undefined
  try {
    if (!target.active) {
      const [active] = await chrome.tabs.query({ active: true, windowId: target.windowId })
      previous = active?.id
      await chrome.tabs.update(target.tabId, { active: true })
      await wait(180)
    }
    const requestId = crypto.randomUUID()
    const response = await chrome.runtime.sendMessage({
      type: 'aiBridge:screenshot',
      requestId,
      tabId: target.tabId,
      itemId: params.itemId || '',
      groupId: params.groupId || '',
    })
    if (!response?.ok) throw Error(response?.error || '截图失败，请刷新 xTab 后重试')
    return response.data
  } finally {
    if (previous && previous !== target.tabId) {
      try {
        await chrome.tabs.update(previous, { active: true })
      } catch {
        /* 原标签页已关闭时保持当前标签页。 */
      }
    }
  }
}

export function aiBridge(): AiBridgeClient {
  if (!client) {
    client = createAiBridgeClient({
      mode: 'extension',
      onState: broadcast,
      screenshot: captureScreenshot,
      browserTools: createAiBrowserTools(chrome),
      widgetRuntime: createWidgetRuntimeBridge(chrome),
    })
  }
  return client
}

/** 后台启动、闹钟和任意 AI 消息都调用一次，保证 MV3 回收后能恢复。 */
export async function ensureAiBridgeStarted(): Promise<void> {
  if (started) {
    await aiBridge().ensureStarted()
    return
  }
  started = true
  await aiBridge()
    .start()
    .catch(() => undefined)
}

export function isAiBridgeMessage(type: unknown): boolean {
  return typeof type === 'string' && type.startsWith('aiBridge:')
}

/** 扩展页面只通过白名单动作读取设置、配对和控制连接。 */
export async function handleAiBridgeMessage(message: Record<string, any>): Promise<unknown> {
  const api = aiBridge()
  await ensureAiBridgeStarted()
  // 打开设置或操作配对时立即探测本机桥接，不等后台退避计时。
  api.wake()
  if (message.type === 'aiBridge:get') {
    return { settings: await api.getSettings(), state: api.getState() }
  }
  if (message.type === 'aiBridge:update') {
    await api.updateSettings(message.patch && typeof message.patch === 'object' ? message.patch : {})
    return { settings: await api.getSettings(), state: api.getState() }
  }
  if (message.type === 'aiBridge:pair') {
    // 使用页面实际展示并确认的版本，不能由后台新探测结果替代。
    await api.pair(message.confirmation)
    return { settings: await api.getSettings(), state: api.getState() }
  }
  if (message.type === 'aiBridge:rejectPairing') {
    await api.rejectPairing()
    return { settings: await api.getSettings(), state: api.getState() }
  }
  if (message.type === 'aiBridge:unpair') {
    await api.unpair()
    return { settings: await api.getSettings(), state: api.getState() }
  }
  if (message.type === 'aiBridge:reset') {
    const reset = await api.resetConnection()
    return { settings: await api.getSettings(), state: api.getState(), reset }
  }
  if (message.type === 'aiBridge:restart') {
    await api.ensureStarted()
    return { settings: await api.getSettings(), state: api.getState() }
  }
  throw Error('不支持的 AI 连接操作')
}
