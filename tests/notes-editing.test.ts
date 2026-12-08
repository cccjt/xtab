import { expect, it } from 'vitest'
it('Markdown 源码格式化保留选区及其他段落', async () => {
  const path = '../native/notes-editing.js',
    { formatMarkdownSelection } = await import(path)
  expect(formatMarkdownSelection('前文重点后文', 2, 4, 'bold')).toEqual({ text: '前文**重点**后文', start: 4, end: 6 })
  expect(formatMarkdownSelection('第一行\n第二行\n尾行', 0, 7, 'bullet')).toEqual({ text: '- 第一行\n- 第二行\n尾行', start: 0, end: 11 })
  expect(formatMarkdownSelection('标题', 0, 2, 'h2').text).toBe('## 标题')
})
it('仅编辑组合键触发格式命令，输入法及普通按键不被抢占', async () => {
  const path = '../native/notes-editing.js',
    { noteShortcut } = await import(path)
  expect(noteShortcut({ key: 'b', ctrlKey: true })).toBe('bold')
  expect(noteShortcut({ key: '2', metaKey: true })).toBe('h2')
  expect(noteShortcut({ key: 'b', ctrlKey: true, isComposing: true })).toBe(null)
  expect(noteShortcut({ key: 'b' })).toBe(null)
})
