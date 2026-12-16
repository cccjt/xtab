export type IntroductionRun = { text: string; bold?: boolean; italic?: boolean; underline?: boolean }
export type IntroductionFormat = 'paragraph' | 'heading' | 'bullet' | 'ordered'
/** 富文本使用结构化样式保存，不保存或执行任意 HTML。 */
export type IntroductionBlock =
  { type: 'text'; text: string; format?: IntroductionFormat; runs?: IntroductionRun[] } | { type: 'image'; src: string; caption: string }
export const INTRODUCTION_LIMIT = 2 * 1024 * 1024
const IMAGE_LIMIT = 512 * 1024

/** 说明图片只允许组件包 assets 下的静态图片，拒绝路径穿越与编码绕过。 */
export function introductionAssetPath(value: string): boolean {
  return (
    value.length <= 240 &&
    /^assets\/[a-z0-9][a-z0-9._/-]*\.(?:png|jpe?g|webp)$/i.test(value) &&
    !value.includes('..') &&
    !value.includes('//')
  )
}

/** 写入和回读共用限额与白名单，避免不可信图文进入详情。 */
export function serializeIntroduction(value: unknown): string {
  if (!Array.isArray(value) || value.length > 40) throw Error('说明最多包含 40 个段落')
  let images = 0,
    characters = 0
  const blocks: IntroductionBlock[] = value.map((block) => {
    if (block?.type === 'text' && typeof block.text === 'string') {
      characters += block.text.length
      const result: IntroductionBlock = { type: 'text', text: block.text }
      if (block.format !== undefined) {
        if (!['paragraph', 'heading', 'bullet', 'ordered'].includes(block.format)) throw Error('说明段落格式无效')
        result.format = block.format
      }
      if (block.runs !== undefined) {
        if (!Array.isArray(block.runs) || block.runs.length > 1000) throw Error('说明文字格式过多')
        result.runs = block.runs.map((run: IntroductionRun) => {
          if (!run || typeof run.text !== 'string') throw Error('说明文字格式无效')
          const clean: IntroductionRun = { text: run.text }
          for (const mark of ['bold', 'italic', 'underline'] as const) {
            if (run[mark] !== undefined) {
              if (typeof run[mark] !== 'boolean') throw Error('说明文字样式无效')
              clean[mark] = run[mark]
            }
          }
          return clean
        })
        if (result.runs!.map((run) => run.text).join('') !== block.text) throw Error('说明文字与格式不一致')
      }
      return result
    }
    if (block?.type === 'image' && typeof block.src === 'string' && typeof block.caption === 'string') {
      images++
      if (
        !introductionAssetPath(block.src) &&
        (block.src.length > IMAGE_LIMIT || !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(block.src))
      )
        throw Error('截图格式无效或超过 512 KB，请选择较小的 PNG、JPEG 或 WebP 图片')
      if (block.caption.length > 500) throw Error('截图说明不能超过 500 字')
      return { type: 'image', src: block.src, caption: block.caption }
    }
    throw Error('图文说明格式无效')
  })
  if (images > 8) throw Error('说明最多添加 8 张截图')
  if (characters > 20000) throw Error('说明文字不能超过 20000 字')
  const result = JSON.stringify(blocks)
  if (result.length > INTRODUCTION_LIMIT) throw Error('图文说明总大小不能超过 2 MB')
  return result
}

/** 缺省兼容历史记录；非法内容由调用方显示错误或回退简介。 */
export function parseIntroduction(value: unknown): IntroductionBlock[] {
  if (value === undefined || value === null || value === '') return []
  if (typeof value !== 'string' || value.length > INTRODUCTION_LIMIT) throw Error('图文说明格式无效或超过 2 MB')
  return JSON.parse(serializeIntroduction(JSON.parse(value))) as IntroductionBlock[]
}

/** 压缩截图后保存在本机说明中，提交审核前不会上传图片。 */
export async function introductionImage(file: File): Promise<IntroductionBlock> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024)
    throw Error('请选择 20 MB 以内的 PNG、JPEG 或 WebP 图片')
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw Error('当前浏览器不能处理图片')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    let src = canvas.toDataURL('image/webp', 0.82)
    if (src.length > IMAGE_LIMIT) src = canvas.toDataURL('image/webp', 0.55)
    const block: IntroductionBlock = { type: 'image', src, caption: '' }
    serializeIntroduction([block])
    return block
  } finally {
    bitmap.close()
  }
}
