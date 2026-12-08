/** 头像图片只接受常见位图，且必须在浏览器内压到小尺寸后再上传。 */
const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp']
/** 头像输出边长：账号卡片按 40px 显示，160px 已覆盖高倍屏。 */
const SIDE = 160
/** 原始文件上限与壁纸保持一致，避免用户误选超大原图。 */
const MAX_BYTES = 8 * 1024 * 1024

/**
 * 居中裁成正方形并压缩为 WebP。
 *
 * <p>为什么不直接把原图转 base64 上传：手机原图动辄 3–5 MB，base64 后再膨胀约 1/3，
 * 会让账号资料和会话存储都变得很重。压到 160px 后通常不足 10 KB，
 * 视觉上在 40px 头像里没有可感知损失。</p>
 *
 * <p>浏览器不支持 WebP 编码时 {@code toDataURL} 会回退 PNG，服务端同样接受。</p>
 */
export async function shrinkAvatar(file: File): Promise<string> {
  if (!ACCEPTED.includes(file.type)) throw Error('请选择 JPG、PNG 或 WebP 图片')
  if (file.size > MAX_BYTES) throw Error('图片不能超过 8 MB')
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw Error('图片无法解析，请换一张重试')
  }
  try {
    const edge = Math.min(bitmap.width, bitmap.height)
    if (!edge) throw Error('图片尺寸无效，请换一张重试')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SIDE
    const context = canvas.getContext('2d')
    if (!context) throw Error('当前浏览器不支持图片处理')
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    // 从原图中心取最大正方形，避免非等比缩放把头像拉变形。
    context.drawImage(bitmap, (bitmap.width - edge) / 2, (bitmap.height - edge) / 2, edge, edge, 0, 0, SIDE, SIDE)
    const data = canvas.toDataURL('image/webp', 0.82)
    if (!data.startsWith('data:image/')) throw Error('图片编码失败，请换一张重试')
    return data
  } finally {
    bitmap.close()
  }
}
