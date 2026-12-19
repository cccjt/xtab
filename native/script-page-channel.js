import { jsonValue } from './script-model.js'

const MESSAGE_LIMIT = 256 * 1024

function messageBytes(text) {
  return typeof TextEncoder === 'function' ? new TextEncoder().encode(text).length : text.length * 3
}

function copyMessage(value) {
  const copy = jsonValue(value === undefined ? null : value)
  if (messageBytes(JSON.stringify(copy)) > MESSAGE_LIMIT) throw Error('页面消息不能超过 256 KB')
  return copy
}

/**
 * 同一组件各页面（卡片、详情、独立页）之间的广播通道。
 * 基于同源 BroadcastChannel，不经过 Service Worker；离开页面即释放订阅。
 */
export function createPageChannel(itemId, onMessage) {
  const id = typeof itemId === 'string' ? itemId : ''
  const source = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : 'p' + String(Math.random())
  let channel = null
  let disposed = false

  function ensure() {
    if (disposed) throw Error('页面通道已关闭')
    if (channel) return channel
    if (typeof BroadcastChannel !== 'function') throw Error('当前环境不支持跨页面消息')
    channel = new BroadcastChannel('xtab-script-page:' + id)
    channel.onmessage = (event) => {
      const data = event?.data
      if (!data || typeof data !== 'object' || typeof data.source !== 'string') return
      if (data.source === source) return
      try {
        if (typeof onMessage === 'function') onMessage(data.data === undefined ? null : data.data)
      } catch {
        /* 宿主回调异常不影响其他页面消息 */
      }
    }
    return channel
  }

  return {
    post(value) {
      if (!id) throw Error('组件标识无效')
      const copy = copyMessage(value)
      const target = ensure()
      try {
        target.postMessage({ source, data: copy })
      } catch (error) {
        throw Error(String(error?.message || '页面消息发送失败'))
      }
    },
    start() {
      if (!id || disposed) return
      try {
        ensure()
      } catch {
        /* 不支持 BroadcastChannel 的环境在发送时报告 */
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      try {
        channel?.close()
      } catch {
        /* 通道已关闭 */
      }
      channel = null
    },
  }
}
