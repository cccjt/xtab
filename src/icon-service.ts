import { apiForm } from './auth'
import { readStore } from './storage'

/** 图标只保存服务端永久公开地址；上传接口沿用 xTab 固定 API 域名。 */
const ORIGIN = 'https://api.ycwlsoft.com'
const MAX_ICON_BYTES = 256 * 1024
const MAX_ICON_SIDE = 256

/** 把 data URL 解码成二进制，避免把整张图片写进桌面配置。 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(String(dataUrl || '').trim())
  if (!match) throw Error('图标图片格式无效')
  try {
    const binary = atob(match[2].replace(/\s+/g, ''))
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return new Blob([bytes], { type: match[1].toLowerCase() })
  } catch {
    throw Error('图标图片解码失败')
  }
}

/** 浏览器环境将任意位图缩到服务端允许的尺寸并统一为 PNG；节点测试环境返回原图。 */
async function normalizedIconBlob(blob: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return blob
  try {
    const bitmap = await createImageBitmap(blob)
    if (bitmap.width <= MAX_ICON_SIDE && bitmap.height <= MAX_ICON_SIDE && blob.type === 'image/png') {
      bitmap.close?.()
      return blob
    }
    const scale = Math.min(1, MAX_ICON_SIDE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close?.()
    const output = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (output) return output
  } catch {
    /* 解码失败交给服务端校验给出错误。 */
  }
  return blob
}

/**
 * 上传桌面自定义图标：登录账号通过 multipart 上传，返回永久公开地址。
 * 配置只保存返回的 URL，不再写入 data:image。
 */
export async function uploadDesktopIcon(source: string | Blob): Promise<string> {
  const session = await readStore<{ token?: string } | null>('session')
  if (!session?.token) throw Error('请先登录后上传图标')
  const original = typeof source === 'string' ? dataUrlToBlob(source) : source
  if (!(original instanceof Blob) || !original.size) throw Error('图标读取失败')
  if (original.size > 4 * 1024 * 1024) throw Error('图标原图不能超过 4 MB')
  // 浏览器端先缩放转 PNG，再按服务端上限校验最终提交大小。
  const blob = await normalizedIconBlob(original)
  if (blob.size > MAX_ICON_BYTES) throw Error('图标不能超过 256 KB')
  const form = new FormData()
  form.append('file', blob, blob.type === 'image/png' ? 'icon.png' : 'icon')
  const result = await apiForm<{ url?: unknown }>('/xtab/icons/upload', session.token, form, { timeout: 30000 })
  if (typeof result?.url !== 'string' || !/^\/xtab\/icons\/[0-9a-f]{64}$/.test(result.url)) throw Error('图标上传返回地址无效')
  return ORIGIN + result.url
}
