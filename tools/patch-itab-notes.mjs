import fs from 'node:fs/promises'
import path from 'node:path'

// 原版弹窗保持列表、增删与保存逻辑，仅替换正文编辑器并开放安全的格式转换接口。
export async function patchItabNotes(target) {
  const file = path.join(target, 'chunks/tiptap-iMnSy1eP.js')
  let code = await fs.readFile(file, 'utf8')
  if (!code.includes('getMarkdown:()=>m()')) {
    for (const [from, to] of [
      ['j(["readonly","limit"]', 'j(["readonly","limit","format"]'],
      ['contentType:"markdown",editable:!n.readonly', 'contentType:n.format==="html"?"html":"markdown",editable:!n.readonly'],
      ['const r=m();r!==', 'const r=n.format==="html"?this.getHTML():m();r!=='],
      ['{contentType:"markdown",emitUpdate:!1}', '{contentType:n.format==="html"?"html":"markdown",emitUpdate:!1}'],
      ['t({focus:()=>', 't({getHTML:()=>r.value?.getHTML()||"",getMarkdown:()=>m(),focus:()=>'],
    ]) {
      if (!code.includes(from)) throw Error('备忘录编辑器补丁锚点缺失：' + from)
      code = code.replace(from, to)
    }
    // 更新监听不依赖回调 this，显式读取当前编辑器引用。
    code = code.replace('n.format==="html"?this.getHTML():m()', 'n.format==="html"?r.value.getHTML():m()')
    // 避免局部 r 与编辑器 ref 重名，保留原版比较逻辑。
    code = code
      .replace('const r=n.format==="html"?r.value.getHTML():m();r!==', 'const value=n.format==="html"?r.value.getHTML():m();value!==')
      .replace('(d=!0,o.value=r)}function m', '(d=!0,o.value=value)}function m')
    await fs.writeFile(file, code)
  }
  // 原版桌面固定便签也复用此编辑器；未显式传格式时按正文识别 HTML。
  if (!code.includes('xtabHtmlMode=()=>')) {
    code = code
      .replace('n.format==="html"?"html":"markdown"', 'xtabHtmlMode()?"html":"markdown"')
      .replace('n.format==="html"?r.value.getHTML():m()', 'xtabHtmlMode()?r.value.getHTML():m()')
      .replace('n.format==="html"?"html":"markdown"', 'xtabHtmlMode()?"html":"markdown"')
      .replace(
        'const n=e,o=P(e,"modelValue"),r=',
        'const n=e,o=P(e,"modelValue"),xtabHtmlMode=()=>n.format==="html"||!n.format&&/^\\s*<(?:p|h[1-6]|div|ul|ol|table|blockquote|pre|strong|b|span)\\b/i.test(o.value||""),r=',
      )
    await fs.writeFile(file, code)
  }
  const content = path.join(target, 'chunks/Content-CvwyWIGV.js')
  let dialog = await fs.readFile(content, 'utf8')
  dialog = dialog.replace('import W from"./tiptap-iMnSy1eP.js"', 'import W from"./notes-editor.js"')
  await fs.writeFile(content, dialog)
  // 左侧列表标题项减小圆角，正文内容区收紧内外边距。
  const dialogCss = path.join(target, 'assets/Content-BBz1DjTU.css')
  let css = await fs.readFile(dialogCss, 'utf8')
  css = css.replaceAll('border-radius:16px', 'border-radius:8px')
  const contentCss =
    '/* 备忘录正文内容区收紧内外边距，正文与标题左缘基本对齐。 */\n' +
    '.xtab-notes-editor-body{padding:8px 46px 8px 12px}\n' +
    '.xtab-notes-editor-body .tiptap.ProseMirror{padding:8px 12px 8px 0}\n' +
    '.xtab-notes-editor-body .tiptap.ProseMirror>*{margin-left:8px}'
  if (!css.includes('.xtab-notes-editor-body{padding:8px 46px 8px 12px}')) css = css.trimEnd() + '\n' + contentCss + '\n'
  await fs.writeFile(dialogCss, css)
  // 仅开放菜单所需排版命令，沿用原版选区与撤销栈。
  if (!code.includes('applyFormat:(command,arg)=>')) {
    const anchor = 't({getHTML:'
    if (!code.includes(anchor)) throw Error('备忘录格式命令补丁锚点缺失')
    code = code.replace(
      anchor,
      't({applyFormat:(command,arg)=>{if(!["toggleBold","toggleItalic","toggleStrike","toggleCode","toggleHeading","toggleBulletList","toggleOrderedList","toggleBlockquote"].includes(command))return false;const chain=r.value?.chain().focus();return chain?.[command]?.(arg).run()||false},getHTML:',
    )
    await fs.writeFile(file, code)
  }
  for (const name of ['itab-notes.js', 'itab-notes-data.js', 'notes-editor.js', 'notes-editing.js'])
    await fs.copyFile('native/' + name, path.join(target, 'chunks', name))
  await fs.copyFile('native/itab-notes.css', path.join(target, 'itab-notes.css'))
}
