import { jsonValue } from './script-model.js'

const MESSAGE_LIMIT = 256 * 1024

/** 统计 UTF-8 字节数，超限时显式报错而非静默截断。 */
function messageBytes(text) {
  return typeof TextEncoder === 'function' ? new TextEncoder().encode(text).length : text.length * 3
}

function messageCopy(value) {
  const copy = jsonValue(value === undefined ? null : value)
  if (messageBytes(JSON.stringify(copy)) > MESSAGE_LIMIT) throw Error('后台消息不能超过 256 KB')
  return copy
}

function extensionRuntime() {
  const runtime = globalThis.chrome?.runtime
  return runtime?.id &&
    typeof runtime.connect === 'function' &&
    typeof runtime.sendMessage === 'function' &&
    typeof runtime.sendMessage === 'function'
    ? runtime
    : null
}

async function runtimeRequest(payload) {
  const runtime = extensionRuntime()
  if (!runtime) throw Error('当前环境不支持后台运行')
  let result
  try {
    result = await runtime.sendMessage({ type: 'backgroundRuntime', ...payload })
  } catch (error) {
    throw Error(String(error?.message || error || '后台暂不可用'))
  }
  if (!result?.ok) throw Error(result?.error || '后台暂不可用')
  return result.data
}

/** 设置页读取已安装组件的后台声明与运行状态。 */
export async function listBackgroundRuntimes() {
  return (await runtimeRequest({ action: 'list' })) || { supported: false, limit: 4, items: [] }
}

export async function startBackgroundRuntime(itemId) {
  return await runtimeRequest({ action: 'start', itemId: String(itemId || '') })
}

export async function stopBackgroundRuntime(itemId) {
  return await runtimeRequest({ action: 'stop', itemId: String(itemId || '') })
}

export async function setBackgroundAutoStart(itemId, enabled) {
  return await runtimeRequest({ action: 'setAutoStart', itemId: String(itemId || ''), enabled: enabled === true })
}

/**
 * 单个组件界面宿主与后台上下文的连接：
 * 连接由长期端口承载，断开时仅在后台仍处于运行状态时自动重连。
 */
export function createBackgroundBridge(itemId, callbacks = {}) {
  const id = typeof itemId === 'string' ? itemId : ''
  if (!id) throw Error('组件标识无效')
  const onBroadcast = typeof callbacks.onBroadcast === 'function' ? callbacks.onBroadcast : () => {}
  const onState = typeof callbacks.onState === 'function' ? callbacks.onState : () => {}
  let port = null
  let disposed = false
  let state = 'stopped'
  let startedAt = 0
  let error = ''
  let serial = 0
  let reconnectTimer
  const pending = new Map()

  function statePayload(next) {
    const name = next?.state === 'running' ? 'running' : next?.state === 'starting' ? 'starting' : 'stopped'
    return {
      state: name,
      startedAt: Number.isFinite(next?.startedAt) ? next.startedAt : 0,
      error: typeof next?.error === 'string' ? next.error : '',
    }
  }

  function emitState(next) {
    const value = statePayload(next)
    const changed = value.state !== state || value.startedAt !== startedAt || value.error !== error
    state = value.state
    startedAt = value.startedAt
    error = value.error
    if (!changed) return
    if (state === 'stopped' && pending.size) rejectPending('后台已停止')
    try {
      onState({ ...value })
    } catch {
      /* 宿主回调异常不影响端口处理 */
    }
  }

  function rejectPending(message) {
    for (const task of [...pending.values()]) {
      pending.delete(task.id)
      task.reject(Error(message))
    }
  }

  function scheduleReconnect() {
    if (disposed || reconnectTimer) return
    if (state !== 'running' && state !== 'starting') return
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined
      if (disposed || (state !== 'running' && state !== 'starting')) return
      try {
        ensurePort()
      } catch {
        scheduleReconnect()
      }
    }, 600)
  }

  function ensurePort() {
    if (disposed) throw Error('组件已停止')
    if (port) return port
    const runtime = extensionRuntime()
    if (!runtime) throw Error('当前环境不支持后台运行')
    let next
    try {
      next = runtime.connect({ name: 'xtab-background-client:' + id })
    } catch (cause) {
      throw Error(String(cause?.message || '后台连接失败'))
    }
    port = next
    next.onMessage.addListener((message) => {
      if (!message || typeof message !== 'object') return
      if (message.kind === 'reply') {
        const task = pending.get(message.requestId)
        if (!task) return
        pending.delete(message.requestId)
        if (message.error) task.reject(Error(String(message.error)))
        else task.resolve(message.value === undefined ? null : message.value)
        return
      }
      if (message.kind === 'broadcast') {
        try {
          onBroadcast(message.data === undefined ? null : message.data)
        } catch {
          /* 忽略宿主回调异常 */
        }
        return
      }
      if (message.kind === 'state') emitState(message)
    })
    next.onDisconnect.addListener(() => {
      if (port !== next) return
      port = null
      rejectPending('后台连接已断开，请重试')
      scheduleReconnect()
    })
    return next
  }

  async function connect(options = {}) {
    if (disposed) throw Error('组件已停止')
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw Error('后台选项无效')
    const start = options.start !== false
    const info = await runtimeRequest({ action: 'ensure', itemId: id, start })
    emitState(info)
    try {
      ensurePort()
    } catch {
      /* 端口连接失败时保留状态，下一次调用或自动重连再建立 */
    }
    return { state, startedAt, error }
  }

  async function post(data) {
    if (disposed) throw Error('组件已停止')
    const copy = messageCopy(data)
    const target = ensurePort()
    const requestId = String(++serial)
    return new Promise((resolve, reject) => {
      pending.set(requestId, { id: requestId, resolve, reject })
      try {
        target.postMessage({ kind: 'post', requestId, data: copy })
      } catch (cause) {
        pending.delete(requestId)
        reject(Error(String(cause?.message || '后台消息发送失败')))
      }
    })
  }

  async function stop() {
    if (disposed) return
    const info = await runtimeRequest({ action: 'stop', itemId: id })
    emitState(info || { state: 'stopped', startedAt: 0, error: '' })
    rejectPending('后台已停止')
    return { state, startedAt, error }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = undefined
    }
    rejectPending('组件已停止')
    const current = port
    port = null
    if (current) {
      try {
        current.disconnect()
      } catch {
        /* 端口已断开 */
      }
    }
  }

  async function handleService(params = {}) {
    const action = params?.action
    if (action === 'connect') return connect(params)
    if (action === 'post') return post(params.data)
    if (action === 'stop') return stop()
    if (action === 'close') {
      const current = port
      port = null
      if (current) {
        try {
          current.disconnect()
        } catch {
          /* 端口已断开 */
        }
      }
      return undefined
    }
    throw Error('不支持的后台操作')
  }

  return {
    connect,
    post,
    stop,
    dispose,
    handleService,
    get state() {
      return state
    },
    get error() {
      return error
    },
  }
}
