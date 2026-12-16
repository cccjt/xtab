import { expect, it } from 'vitest'
import { parseIntroduction, serializeIntroduction } from '../src/plugin-introduction'
import { introductionHtml, readIntroductionEditor } from '../src/desktop/introduction-rich-text'

const image = 'data:image/png;base64,iVBORw0KGgo='

it('图文按顺序往返且不把文字作为 HTML', () => {
  const blocks = [
    { type: 'text', text: '<script>alert(1)</script>\n使用说明' },
    { type: 'image', src: image, caption: '截图' },
  ]
  expect(parseIntroduction(serializeIntroduction(blocks))).toEqual(blocks)
  expect(parseIntroduction(undefined)).toEqual([])
})

it('富文本段落、强调和列表安全往返，兼容历史纯文字', () => {
  const blocks = [
    { type: 'text', text: '使用方法', format: 'heading' },
    {
      type: 'text',
      text: '点击开始',
      format: 'bullet',
      runs: [
        { text: '点击', bold: true },
        { text: '开始', italic: true, underline: true },
      ],
    },
    { type: 'text', text: '<script>危险</script>' },
  ]
  expect(parseIntroduction(serializeIntroduction(blocks))).toEqual(blocks)
  expect(introductionHtml(blocks as any)).toBe(
    '<h3>使用方法</h3><ul><li><strong>点击</strong><u><em>开始</em></u></li></ul><p>&lt;script&gt;危险&lt;/script&gt;</p>',
  )
  expect(() => serializeIntroduction([{ type: 'text', text: '甲', runs: [{ text: '乙' }] }])).toThrow()
  expect(() => serializeIntroduction([{ type: 'text', text: '甲', format: 'script' }])).toThrow()
  expect(() => serializeIntroduction([{ type: 'text', text: '甲', runs: [{ text: '甲', bold: 'yes' }] }])).toThrow()
})

/** 构造最小 DOM 树，验证浏览器生成的嵌套标记及列表不会丢字。 */
function element(tagName: string, ...childNodes: any[]): any {
  return { nodeType: 1, tagName: tagName.toUpperCase(), childNodes, style: {}, getAttribute: () => null }
}
const textNode = (textContent: string) => ({ nodeType: 3, textContent })

it('从编辑区提取格式、段落与换行，丢弃可执行标签', () => {
  const root = element(
    'div',
    element('h3', textNode('标题')),
    element('ul', element('li', element('b', textNode('粗体')), textNode('普通'))),
    element('p', textNode('第一行'), element('br'), textNode('第二行')),
    element('script', textNode('alert(1)')),
  )
  expect(readIntroductionEditor(root)).toEqual([
    { type: 'text', text: '标题', format: 'heading' },
    { type: 'text', text: '粗体普通', format: 'bullet', runs: [{ text: '粗体', bold: true }, { text: '普通' }] },
    { type: 'text', text: '第一行\n第二行' },
  ])
})

it('图注段落和软换行不会合并，局部取消加粗能保存', () => {
  const caption = element('figcaption', textNode('第一行'), element('div', textNode('第二行')), element('br'), textNode('第三行'))
  const img = element('img')
  img.getAttribute = () => image
  const figure = element('figure', img, caption)
  figure.querySelector = (selector: string) => (selector === 'img' ? img : caption)
  const normal = element('span', textNode('普通'))
  normal.style = { fontWeight: 'normal' }
  expect(readIntroductionEditor(element('div', element('p', element('b', textNode('粗体'), normal)), figure))).toEqual([
    { type: 'text', text: '粗体普通', runs: [{ text: '粗体', bold: true }, { text: '普通' }] },
    { type: 'image', src: image, caption: '第一行\n第二行\n第三行' },
  ])
})

it('拒绝可执行图片地址、超限图片和说明', () => {
  for (const src of ['javascript:alert(1)', 'data:image/svg+xml;base64,PHN2Zz4=', 'https://example.test/a.png']) {
    expect(() => serializeIntroduction([{ type: 'image', src, caption: '' }])).toThrow()
  }
  expect(() => serializeIntroduction([{ type: 'text', text: '字'.repeat(20001) }])).toThrow()
  expect(() => serializeIntroduction(Array.from({ length: 9 }, () => ({ type: 'image', src: image, caption: '' })))).toThrow()
})
