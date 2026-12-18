import { readPluginFile } from '../native/plugin-package-store.js'

/** 组件包内的卡片截图路径；提交审核时由编辑器预览自动生成，商城列表只读取该图片。 */
export const PLUGIN_PREVIEW_PATH = 'assets/preview.webp'
/** 预览图体积上限，避免把过大的整屏截图写入每个组件包。 */
export const PLUGIN_PREVIEW_LIMIT = 512 * 1024
const PREVIEW_DATA_URL = /^data:image\/(?:webp|png|jpeg);base64,/i
const PLUGIN_KEY = /^[A-Za-z0-9_-]{1,40}$/

/** 判断当前环境是否可使用标签页截图能力（网页版没有扩展 API）。 */
export function canCapturePreview(): boolean {
  return typeof (globalThis as any).chrome?.tabs?.captureVisibleTab === 'function'
}

/** 从本机已缓存的组件包读取卡片截图，缺失或内容无效时返回 null。 */
export async function readPluginPreviewImage(id: string): Promise<string | null> {
  if (!PLUGIN_KEY.test(id || '')) return null
  try {
    const url = await readPluginFile(id, PLUGIN_PREVIEW_PATH, 'dataurl')
    return typeof url === 'string' && PREVIEW_DATA_URL.test(url) && url.length <= PLUGIN_PREVIEW_LIMIT * 1.5 ? url : null
  } catch {
    return null
  }
}

/** 先读本机包内截图；缺失时允许下载方补齐运行包后再读取，失败不阻断列表展示。 */
export async function loadPluginPreview(id: string, download?: () => Promise<unknown>): Promise<string | null> {
  const cached = await readPluginPreviewImage(id)
  if (cached) return cached
  if (!download) return null
  try {
    await download()
    return await readPluginPreviewImage(id)
  } catch {
    return null
  }
}

/** 读取当前窗口可见标签页截图；返回 PNG data URL。 */
function captureVisibleTab(): Promise<string> {
  const api = (globalThis as any).chrome
  if (typeof api?.tabs?.captureVisibleTab !== 'function') return Promise.reject(Error('当前环境不支持组件截图'))
  return new Promise((resolve, reject) => {
    try {
      const done = (url?: string) => {
        const error = api.runtime?.lastError
        if (error || !url) reject(Error(error?.message || '截取组件卡片失败'))
        else resolve(url)
      }
      const windowId = api.windows?.WINDOW_ID_CURRENT
      if (typeof windowId === 'number') api.tabs.captureVisibleTab(windowId, { format: 'png' }, done)
      else api.tabs.captureVisibleTab({ format: 'png' }, done)
    } catch (reason) {
      reject(reason)
    }
  })
}

/** 把 canvas 编码为 WebP 字节；体积超限时逐级降低质量，仍超限则放弃截图。 */
async function encodePreview(canvas: HTMLCanvasElement): Promise<Uint8Array | null> {
  const toBlob = (quality: number) =>
    new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob(resolve, 'image/webp', quality)
      } catch {
        resolve(null)
      }
    })
  for (const quality of [0.9, 0.72, 0.55]) {
    const blob = await toBlob(quality)
    if (!blob || blob.size <= 0) continue
    if (blob.size > PLUGIN_PREVIEW_LIMIT) continue
    return new Uint8Array(await blob.arrayBuffer())
  }
  return null
}

/**
 * 截取指定可见元素并裁剪为组件卡片图片。
 * 元素必须完整位于当前视口内；不满足、缺少扩展能力或编码失败时返回 null，不阻断提交审核。
 */
export async function captureElementPreview(element: Element | null | undefined): Promise<Uint8Array | null> {
  if (!element || !canCapturePreview()) return null
  const rect = element.getBoundingClientRect()
  const viewportWidth = Number(globalThis.innerWidth) || 0,
    viewportHeight = Number(globalThis.innerHeight) || 0
  if (
    rect.width < 8 ||
    rect.height < 8 ||
    viewportWidth < 1 ||
    viewportHeight < 1 ||
    rect.left < -0.5 ||
    rect.top < -0.5 ||
    rect.right > viewportWidth + 0.5 ||
    rect.bottom > viewportHeight + 0.5
  )
    return null
  let bitmap: ImageBitmap | null = null
  try {
    const imageUrl = await captureVisibleTab()
    const blob = await (await fetch(imageUrl)).blob()
    bitmap = await createImageBitmap(blob)
    const scaleX = bitmap.width / viewportWidth,
      scaleY = bitmap.height / viewportHeight
    let width = Math.max(1, Math.round(rect.width * scaleX)),
      height = Math.max(1, Math.round(rect.height * scaleY))
    // 超大卡片缩小到适合列表与详情展示的尺寸，避免 WebP 超过包内限额。
    const shrink = Math.min(1, 720 / Math.max(width, height))
    if (shrink < 1) {
      width = Math.max(1, Math.round(width * shrink))
      height = Math.max(1, Math.round(height * shrink))
    }
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(
      bitmap,
      Math.round(rect.left * scaleX),
      Math.round(rect.top * scaleY),
      Math.round(rect.width * scaleX),
      Math.round(rect.height * scaleY),
      0,
      0,
      width,
      height,
    )
    return await encodePreview(canvas)
  } catch {
    return null
  } finally {
    bitmap?.close?.()
  }
}
