import {
  introductionAssetPath,
  serializeIntroduction,
  type IntroductionBlock,
  type IntroductionFormat,
  type IntroductionRun,
} from '../plugin-introduction'

/** 只由已验证的结构生成 HTML；用户文字、图注和属性始终转义。 */
export function introductionHtml(blocks: IntroductionBlock[], editing = false, images?: Record<string, string>): string {
  const safe = JSON.parse(serializeIntroduction(blocks)) as IntroductionBlock[]
  const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  let list = ''
  const html: string[] = []
  for (const block of safe) {
    const nextList = block.type === 'text' ? (block.format === 'bullet' ? 'ul' : block.format === 'ordered' ? 'ol' : '') : ''
    if (list !== nextList) {
      if (list) html.push(`</${list}>`)
      if (nextList) html.push(`<${nextList}>`)
      list = nextList
    }
    if (block.type === 'image') {
      const display = images && introductionAssetPath(block.src) ? images[block.src] || '' : block.src
      html.push(
        `<figure${editing ? ' contenteditable="false"' : ''}><img${display ? ` src="${escape(display)}"` : ''}${editing ? ` data-introduction-src="${escape(block.src)}"` : ''} alt="${escape(block.caption || '组件截图')}"${editing ? '' : ' loading="lazy"'}><figcaption${editing ? ' contenteditable="true" aria-label="截图说明" data-placeholder="为截图添加说明"' : ''}>${escape(block.caption)}</figcaption></figure>`,
      )
      continue
    }
    const content = (block.runs || [{ text: block.text }])
      .map((run) => {
        let text = escape(run.text).replace(/\n/g, '<br>')
        if (run.bold) text = `<strong>${text}</strong>`
        if (run.italic) text = `<em>${text}</em>`
        if (run.underline) text = `<u>${text}</u>`
        return text
      })
      .join('')
    const tag = list ? 'li' : block.format === 'heading' ? 'h3' : 'p'
    html.push(`<${tag}>${content || (editing ? '<br>' : '')}</${tag}>`)
  }
  if (list) html.push(`</${list}>`)
  return html.join('')
}

/** 将浏览器编辑标记降为白名单结构；嵌套列表按段保存，不接收脚本或外链图片。 */
export function readIntroductionEditor(root: HTMLElement): IntroductionBlock[] {
  const blocks: IntroductionBlock[] = []
  /** 图注允许换行，保留 BR 与浏览器生成的段落边界。 */
  const captionText = (node: Node): string => {
    let text = ''
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) text += child.textContent || ''
      else if (child.nodeType === 1) {
        const tag = (child as Element).tagName.toLowerCase()
        if (tag === 'br') text += '\n'
        else if (!['script', 'style', 'iframe', 'object', 'svg'].includes(tag)) {
          if (['div', 'p'].includes(tag) && text && !text.endsWith('\n')) text += '\n'
          text += captionText(child)
        }
      }
    }
    return text
  }
  const visit = (container: Node, format?: IntroductionFormat, inherited: Omit<IntroductionRun, 'text'> = {}) => {
    let runs: IntroductionRun[] = []
    const append = (text: string, marks: Omit<IntroductionRun, 'text'>) => {
      if (!text) return
      const last = runs.at(-1)
      if (last && last.bold === marks.bold && last.italic === marks.italic && last.underline === marks.underline) last.text += text
      else runs.push({ text, ...marks })
    }
    const flush = (empty = false) => {
      if (!runs.length && !empty) return
      // 浏览器用单个 BR 表示空段落，不将占位换行保存为内容。
      if (runs.length === 1 && runs[0]!.text === '\n') runs = []
      const block: IntroductionBlock = { type: 'text', text: runs.map((run) => run.text).join('') }
      if (format && format !== 'paragraph') block.format = format
      if (runs.some((run) => run.bold || run.italic || run.underline)) block.runs = runs
      blocks.push(block)
      runs = []
    }
    const walk = (node: Node, marks: Omit<IntroductionRun, 'text'>) => {
      if (node.nodeType === 3) return append(node.textContent || '', marks)
      if (node.nodeType !== 1) return
      const el = node as HTMLElement,
        tag = el.tagName.toLowerCase()
      if (['script', 'style', 'iframe', 'object', 'svg'].includes(tag)) return
      if (tag === 'br') return append('\n', marks)
      if (tag === 'figure' || tag === 'img') {
        flush()
        const img = tag === 'img' ? el : el.querySelector('img')
        const caption = tag === 'figure' ? el.querySelector('figcaption') : null
        if (img)
          blocks.push({
            type: 'image',
            src: img.getAttribute('data-introduction-src') || img.getAttribute('src') || '',
            caption: caption ? captionText(caption) : '',
          })
        return
      }
      if (['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'ul', 'ol', 'blockquote'].includes(tag)) {
        flush()
        const nextFormat = /^h[1-6]$/.test(tag) ? 'heading' : tag === 'ul' ? 'bullet' : tag === 'ol' ? 'ordered' : format
        visit(el, nextFormat, marks)
        return
      }
      const next = { ...marks }
      if (el.style?.fontWeight === 'normal' || el.style?.fontWeight === '400') delete next.bold
      if (el.style?.fontStyle === 'normal') delete next.italic
      if (el.style?.textDecorationLine === 'none') delete next.underline
      if (tag === 'b' || tag === 'strong' || el.style?.fontWeight === 'bold' || Number(el.style?.fontWeight) >= 600) next.bold = true
      if (tag === 'i' || tag === 'em' || el.style?.fontStyle === 'italic') next.italic = true
      if (tag === 'u' || el.style?.textDecorationLine?.includes('underline')) next.underline = true
      for (const child of Array.from(el.childNodes)) walk(child, next)
    }
    for (const child of Array.from(container.childNodes)) walk(child, inherited)
    flush(!container.childNodes.length)
  }
  visit(root)
  serializeIntroduction(blocks)
  return blocks
}
