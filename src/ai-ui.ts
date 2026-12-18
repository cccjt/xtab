import { ref } from 'vue'
import { isExtension } from './bridge'
import { createAiBridgeClient, type AiBridgeClient } from './ai-client'
import type { AiBridgePublicSettings, AiBridgeState, AiPairingConfirmation } from './ai-protocol'
import { executeWidgetRuntime } from './widget-runtime'

const settings = ref<AiBridgePublicSettings>()
const state = ref<AiBridgeState>()
const error = ref('')

let initialized = false
let initTask: Promise<void> | undefined
let webClient: AiBridgeClient | undefined
let removeRuntimeListener: (() => void) | undefined
let pollTimer: ReturnType<typeof setInterval> | undefined

function apply(data?: { settings?: AiBridgePublicSettings; state?: AiBridgeState }) {
  if (data?.settings) settings.value = data.settings
  if (data?.state) state.value = data.state
}

function mergeState(next: AiBridgeState) {
  state.value = next
  if (!settings.value) return
  settings.value = {
    ...settings.value,
    enabled: next.enabled,
    showIndicator: next.showIndicator,
    guideSeen: next.guideSeen,
    port: next.port,
    paired: next.paired,
  }
}

async function extensionRequest(type: string, payload: Record<string, unknown> = {}) {
  const result = await globalThis.chrome?.runtime?.sendMessage({ type, ...payload })
  if (!result?.ok) throw Error(result?.error || 'AI 连接后台暂不可用')
  return result.data
}

async function loadExtension() {
  apply(await extensionRequest('aiBridge:get'))
  const listener = (message: { type?: string; state?: AiBridgeState }) => {
    if (message?.type === 'aiBridge:state' && message.state) mergeState(message.state)
  }
  globalThis.chrome?.runtime?.onMessage?.addListener(listener)
  removeRuntimeListener = () => globalThis.chrome?.runtime?.onMessage?.removeListener(listener)
  pollTimer = setInterval(() => {
    if (!document.hidden) void refresh()
  }, 30000)
}

async function loadWeb() {
  webClient = createAiBridgeClient({
    mode: 'web',
    widgetRuntime: executeWidgetRuntime,
    onState: (next) => mergeState(next),
  })
  await webClient.start()
  settings.value = await webClient.getSettings()
  state.value = webClient.getState()
}

async function init() {
  try {
    if (isExtension) await loadExtension()
    else await loadWeb()
  } catch (reason) {
    error.value = String((reason as Error)?.message || reason)
  }
}

export function useAiBridgeStore() {
  if (!initialized) {
    initialized = true
    initTask = init()
  }
  return { settings, state, error, refresh, update, pair, rejectPairing, unpair, reset }
}

async function refresh() {
  if (initTask) await initTask
  try {
    if (isExtension) apply(await extensionRequest('aiBridge:get'))
    else if (webClient) {
      // 打开设置页立即探测本机桥接，不等后台退避计时。
      webClient.wake()
      settings.value = await webClient.getSettings()
      state.value = webClient.getState()
    }
    error.value = ''
  } catch (reason) {
    error.value = String((reason as Error)?.message || reason)
  }
  // 复制提示词等依赖最新身份的调用方必须能识别刷新失败，不能误用缓存状态。
  return { settings: settings.value, state: state.value, error: error.value }
}

async function update(patch: { enabled?: boolean; showIndicator?: boolean; guideSeen?: boolean; port?: number }) {
  if (initTask) await initTask
  try {
    if (isExtension) apply(await extensionRequest('aiBridge:update', { patch }))
    else if (webClient) {
      await webClient.updateSettings(patch)
      settings.value = await webClient.getSettings()
      state.value = webClient.getState()
    }
    error.value = ''
  } catch (reason) {
    error.value = String((reason as Error)?.message || reason)
    throw reason
  }
  return { settings: settings.value, state: state.value }
}

/** 原样转发用户所见的身份快照，后台刷新不能改变本次确认内容。 */
async function pair(confirmation: AiPairingConfirmation) {
  if (initTask) await initTask
  try {
    if (isExtension) apply(await extensionRequest('aiBridge:pair', { confirmation }))
    else if (webClient) {
      await webClient.pair(confirmation)
      settings.value = await webClient.getSettings()
      state.value = webClient.getState()
    }
    error.value = ''
  } catch (reason) {
    error.value = String((reason as Error)?.message || reason)
    throw reason
  }
  return { settings: settings.value, state: state.value }
}

async function rejectPairing() {
  if (initTask) await initTask
  try {
    if (isExtension) apply(await extensionRequest('aiBridge:rejectPairing'))
    else if (webClient) {
      await webClient.rejectPairing()
      settings.value = await webClient.getSettings()
      state.value = webClient.getState()
    }
    error.value = ''
  } catch (reason) {
    error.value = String((reason as Error)?.message || reason)
    throw reason
  }
  return { settings: settings.value, state: state.value }
}

async function unpair() {
  if (initTask) await initTask
  try {
    if (isExtension) apply(await extensionRequest('aiBridge:unpair'))
    else if (webClient) {
      await webClient.unpair()
      settings.value = await webClient.getSettings()
      state.value = webClient.getState()
    }
    error.value = ''
  } catch (reason) {
    error.value = String((reason as Error)?.message || reason)
    throw reason
  }
  return { settings: settings.value, state: state.value }
}

/** 用户重置：清空本机配对并让桥接释放残留占用，结果供设置页提示。 */
async function reset() {
  if (initTask) await initTask
  try {
    let data: any
    if (isExtension) data = await extensionRequest('aiBridge:reset')
    else if (webClient) {
      const result = await webClient.resetConnection()
      data = { settings: await webClient.getSettings(), state: webClient.getState(), reset: result }
    }
    apply(data)
    error.value = ''
    return data
  } catch (reason) {
    error.value = String((reason as Error)?.message || reason)
    throw reason
  }
}

/** 页面关闭时释放网页版连接；扩展后台由 Service Worker 自行管理。 */
export function stopAiBridgeStore() {
  removeRuntimeListener?.()
  removeRuntimeListener = undefined
  clearInterval(pollTimer)
  pollTimer = undefined
  webClient?.stop()
  webClient = undefined
  initialized = false
  initTask = undefined
}
