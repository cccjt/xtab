import { assetPath } from './layout'

export const ICON_PREVIEW_PREFIX = 'xtab:icon-preview:v1:'
const MAX_ITEM = 32 * 1024,
  MAX_TOTAL = 1024 * 1024,
  MAX_COUNT = 128,
  TTL = 7 * 86400_000
interface Preview {
  owner: string
  id: string
  source: string
  token: string
  image: string
  at: number
}
const keyOf = (owner: string, id: string) => ICON_PREVIEW_PREFIX + encodeURIComponent(owner) + ':' + encodeURIComponent(id)
const validImage = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= MAX_ITEM && /^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(value)
const eligible = (source: string) => typeof source === 'string' && !!source && source.length <= 8192 && !/^(data|blob):/.test(source)
/** 同步预览是可丢弃的本机图片，不复制大图、网络地址或可执行 SVG 到显示层。 */
function valid(value: Preview, now: number) {
  return (
    value &&
    typeof value.owner === 'string' &&
    typeof value.id === 'string' &&
    typeof value.token === 'string' &&
    eligible(value.source) &&
    Number.isFinite(value.at) &&
    value.at <= now &&
    now - value.at < TTL &&
    (value.image === '' || validImage(value.image))
  )
}
/** 每次读取实际存储，不用内存清单把其他标签删除的记录写回来。 */
function records(): { key: string; value: Preview; size: number }[] {
  const rows: { key: string; value: Preview; size: number }[] = []
  try {
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key?.startsWith(ICON_PREVIEW_PREFIX)) keys.push(key)
    }
    for (const key of keys) {
      try {
        const raw = localStorage.getItem(key)!
        rows.push({ key, value: JSON.parse(raw), size: raw.length })
      } catch {
        localStorage.removeItem(key)
      }
    }
  } catch {
    /* 禁用存储时退回正常图片加载。 */
  }
  return rows
}
/** 启动、写入和定时兜底同时限制待生成租约及图片，避免孤立元数据增长。 */
export function sweepIconPreviews(now = Date.now()) {
  let count = 0,
    total = 0
  try {
    for (const row of records().sort((a, b) => (b.value?.at || 0) - (a.value?.at || 0))) {
      if (!valid(row.value, now) || count >= MAX_COUNT || total + row.size > MAX_TOTAL) localStorage.removeItem(row.key)
      else {
        count++
        total += row.size
      }
    }
  } catch {
    /* 配额/隐私模式不阻止桌面。 */
  }
}
/** 首屏同步读取并绑定实例租约；删除后旧异步任务没有权限重建记录。 */
export function beginIconPreview(owner: string, id: string, source: string): Preview {
  const fresh: Preview = { owner, id, source, token: '', image: '', at: Date.now() }
  if (!id || !eligible(source)) return fresh
  try {
    const key = keyOf(owner, id),
      current = JSON.parse(localStorage.getItem(key) || 'null') as Preview
    if (valid(current, Date.now()) && current.owner === owner && current.id === id && current.source === source) return current
    fresh.token = crypto.randomUUID()
    localStorage.setItem(key, JSON.stringify(fresh))
    sweepIconPreviews()
  } catch {
    fresh.token = ''
  }
  return fresh
}
/** 同实例覆盖，不追加历史；内容相同不重写，保留原有效期。 */
export function saveIconPreview(lease: Preview, image: string): boolean {
  if (!lease.token || (image !== '' && !validImage(image))) return false
  try {
    const key = keyOf(lease.owner, lease.id),
      current = JSON.parse(localStorage.getItem(key) || 'null') as Preview
    if (!valid(current, Date.now()) || current.token !== lease.token || current.source !== lease.source) return false
    if (current.image !== image) {
      localStorage.setItem(key, JSON.stringify({ ...current, image, at: Date.now() }))
      sweepIconPreviews()
    }
    return true
  } catch {
    return false
  }
}
/** 以完整桌面（含隐藏分组、文件夹）为准回收，来源替换及文字图标不保留旧预览。 */
export function reconcileIconPreviews(owner: string, desktop: unknown) {
  const active = new Map<string, string>()
  const walk = (value: unknown) => {
    if (!value || typeof value !== 'object') return
    const node = value as Record<string, unknown>
    if (typeof node.id === 'string' && typeof node.src === 'string' && (!node.type || node.type === 'icon'))
      active.set(node.id, assetPath(node.src))
    for (const list of [node.navConfig, node.children]) if (Array.isArray(list)) list.forEach(walk)
  }
  walk(desktop)
  try {
    for (const { key, value } of records())
      if (value?.owner === owner && active.get(value.id) !== value.source) localStorage.removeItem(key)
  } catch {
    /* 只清自己的显示缓存。 */
  }
  sweepIconPreviews()
}
/** 重置只清预览命名空间，不触碰用户图标原图或业务数据。 */
export function clearIconPreviews() {
  try {
    for (const { key } of records()) localStorage.removeItem(key)
  } catch {
    /* 存储不可用时忽略。 */
  }
}

/** 解码现有本地地址后生成等比小图；不自行下载外链，失败保留现有预览。 */
export function renderIconPreview(url: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve) => {
    const image = new Image()
    const finish = (value = '') => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      image.onload = image.onerror = null
      image.removeAttribute('src')
      resolve(value)
    }
    const abort = () => finish()
    const timer = setTimeout(abort, 5000)
    signal.addEventListener('abort', abort, { once: true })
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        // 复杂照片先降低预览尺寸，不能为首屏小图突破容量限制。
        for (const edge of [256, 128, 64]) {
          const scale = edge / Math.max(image.naturalWidth, image.naturalHeight)
          canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
          canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
          canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
          const value = canvas.toDataURL('image/png')
          if (validImage(value)) {
            finish(value)
            return
          }
        }
        // 原图已成功解码，仅预览转换失败时仍交付原图，避免旧预览永久遮住更新。
        finish(url)
      } catch {
        finish(url)
      }
    }
    image.onerror = abort
    if (signal.aborted || !url || /^https?:/.test(url)) finish()
    else image.src = url
  })
}
/** 保持首屏图片直到新版解码成功；未变化不换 src，切账号/来源与销毁均取消迟到任务。 */
export function createIconPreviewSession(changed: (image: string) => void, load = renderIconPreview) {
  let identity = '',
    resolved = '',
    shown = '',
    lease: Preview | undefined,
    controller: AbortController | undefined,
    closed = false
  const show = (value: string) => {
    if (value !== shown) {
      shown = value
      changed(value)
    }
  }
  return {
    update(owner: string, id: string, source: string, url: string) {
      if (closed) return
      const next = JSON.stringify([owner, id, source])
      if (next !== identity) {
        controller?.abort()
        identity = next
        resolved = ''
        lease = beginIconPreview(owner, id, source)
        show(lease.image || (!eligible(source) ? url : ''))
      }
      if (!url) {
        controller?.abort()
        resolved = ''
        return
      }
      if (url === resolved) return
      resolved = url
      controller?.abort()
      if (!lease?.token) {
        show(url)
        return
      }
      const current = new AbortController(),
        record = lease
      controller = current
      void load(url, current.signal)
        .then((image) => {
          if (current.signal.aborted || closed) return
          if (image) {
            saveIconPreview(record, validImage(image) ? image : '')
            show(image)
          } else if (!shown) show(url)
        })
        .catch(() => {
          if (!current.signal.aborted && !closed && !shown) show(url)
        })
    },
    dispose() {
      closed = true
      controller?.abort()
      lease = undefined
      shown = ''
    },
  }
}
