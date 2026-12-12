import { referencePath } from './reference-path.mjs'
import fs from 'node:fs'
import path from 'node:path'

// 从参考构建的样式表里抽取桌面外壳所需的规则，落成自有样式文件；之后修改不再依赖原版产物。
const dir = referencePath('public/media/assets')
const sources = [
  'main-hoR8XHF2.css',
  'HomeNavGroup-Dg6lL5Bu.css',
  'HomeContextmenu-COc9MZ84.css',
  'el-popover-Ciemdyvv.css',
  'el-dialog-DdHdkgt4.css',
  'el-input-Dy55eG3t.css',
  'el-overlay-BKLuON5C.css',
  'el-message-B2GHqN2t.css',
  'd-button-CwmpYApa.css',
  'css-euuXotfQ.css',
  'Content-DR_7IxJO.css',
  'EngineBar-D3TwoXUK.css',
  'SearchEnginePicker-CSxa3kWR.css',
  'index-C1fg4KR8.css',
  'el-checkbox-CzNtyWdF.css',
  'el-checkbox-group-D_6SYB2i.css',
  'IconFolderDialog-DqBJJDkx.css',
  'd-contextmenu-CZGIAlVH.css',
  '../adapter.css',
  'd-icon-B05F9kaq.css',
  'd-text-icon-CXX6ZX7A.css',
  'base-DXbYQzL0.css',
  'common-CyrZFrqc.css',
]
const OUT = 'src/desktop/reference-desktop.css'
const tokens = [
  'app-header',
  'app-main',
  'app-sidebar',
  'app-sidebar-body',
  'app-group-item',
  'app-group-popover',
  'app-group-icon',
  'el-popover',
  'el-dialog',
  'el-overlay',
  'el-input',
  'd-button',
  'el-notification',
  'el-message',
  'un-icon-del',
  'app-date-box',
  'app-time',
  'colon',
  'app-date',
  'time-month',
  'time-week',
  'time-lunar',
  'app-search-box',
  'app-search-wrap',
  'app-icon-grid-wrap',
  'app-search-wrap',
  'se-form',
  'se-engine',
  'se-icon',
  'se-input',
  'se-clear',
  'se-submit',
  'se-engines',
  's-e-main',
  'el-checkbox',
  'home-menu-item',
  'global-search',
  'app-recommend',
  'icon-folder',
  'icon-dialog-model',
  '#menufolder-dialog',
  'd-contextmenu',
  'xtab-size-controls',
  'xtab-size-slider',
  'xtab-selection',
  'xtab-selecting',
  'app-icon-grid',
  'app-icon-wrap',
  'app-icon-item',
  'icon-grid-scroll',
  'app-grid',
  'app-item',
  'app-item-icon',
  'app-item-img',
  'app-item-title',
  'd-text-icon',
  'd-text-txt',
  'd-icon',
  'd-elip',
  'el-avatar',
  'ac',
  'xtab-date',
  'd-flex-center',
  'd-scrollbar-hide',
  'select-icon',
  '.hh',
  '.mm',
  '.sec',
  '.f12',
  '.f14',
  '.f20',
  '.f22',
  '.opacity-60',
  '.w-full',
  '.h-full',
  '.size-full',
  '.flex',
  '.flex-col',
  '.items-center',
  '.justify-center',
  '.justify-between',
  '.text-center',
  '.text-xs',
  '.relative',
  '.absolute',
  '.fixed',
  '.top-0',
  '.bottom-0',
  '.left-0',
  '.right-0',
  '.top-1/2',
  '.right-0.5',
  '.mt-\\[-5px\\]',
  '.overflow-hidden',
  '.cursor-pointer',
  '.select-none',
  '.z-10',
  '.bg-transparent',
  '.leading-5',
  '.hover\\:opacity-9',
]
const blocked = ['calendar-icon', 'weather-icon', 'notes-icon', 'topsearch-icon', 'xtab-xtab-', 'd-calendar', 'calendar-', 'widget-']
// 归档不完整时明确报错，避免生成缺少规则的样式后覆盖已对齐源码。
const files = sources
for (const name of files) {
  if (!fs.existsSync(path.join(dir, name))) throw new Error('参考样式缺失：' + path.join(dir, name))
}
const output = []

/** 按大括号深度切分顶层规则，@media/@supports 整块保留。 */
function blocks(css) {
  const result = [],
    length = css.length
  let start = 0,
    depth = 0,
    inComment = false
  for (let i = 0; i < length; i++) {
    const char = css[i],
      next = css[i + 1]
    if (!inComment && char === '/' && next === '*') {
      inComment = true
      i++
      continue
    }
    if (inComment) {
      if (char === '*' && next === '/') {
        inComment = false
        i++
      }
      continue
    }
    if (char === '{') depth++
    else if (char === '}') {
      depth--
      if (depth === 0) {
        result.push(css.slice(start, i + 1).trim())
        start = i + 1
      }
    }
  }
  return result
}

/** 判断选择器是否需要：命中 token 且不含卡片模板类。 */
function wanted(selector) {
  if (blocked.some((word) => selector.includes(word))) return false
  return tokens.some((token) => selector.includes(token))
}

/** 收集规则：普通规则直接判断，@media 内部逐条判断并保留外层。 */
function collect(block, source, kept) {
  const open = block.indexOf('{')
  if (open < 0) return
  const prelude = block.slice(0, open).trim()
  // 菜单的弹出动画也属于原版行为，不能只抽取选择器而丢掉关键帧。
  if (source === 'd-contextmenu-CZGIAlVH.css' && prelude.startsWith('@keyframes')) {
    kept.push({ source, text: block })
    return
  }
  if (prelude.startsWith('@media') || prelude.startsWith('@supports')) {
    const inner = block.slice(open + 1, block.lastIndexOf('}'))
    const lines = blocks(inner).filter((rule) => wanted(rule.slice(0, rule.indexOf('{'))))
    if (lines.length) kept.push({ source, text: `${prelude}{${lines.join('')}}` })
    return
  }
  if (prelude.startsWith('@')) return
  if (wanted(prelude)) kept.push({ source, text: block })
}

const kept = []
for (const file of files) {
  const css = fs.readFileSync(path.join(dir, file), 'utf8')
  for (const block of blocks(css)) collect(block, file, kept)
}

// 去重：同一规则可能同时出现在多个分块样式里。
const seen = new Set()
const unique = kept.filter((item) => {
  if (seen.has(item.text)) return false
  seen.add(item.text)
  return true
})

output.push('/* 桌面外壳样式：从参考构建的样式表抽取后落到自有仓库，后续修改直接改这里，不再依赖原版文件。 */')
output.push(`/* 来源分块：${[...new Set(unique.map((item) => item.source))].join('、')} */`)
output.push('/* 作用域属性（data-v-*）与原版一致，模板里保留了对应属性，删除属性会导致样式失效。 */')
for (const item of unique) output.push(item.text)

fs.writeFileSync(OUT, output.join('\n\n') + '\n')
console.log('规则数', unique.length, '文件大小', fs.statSync(OUT).size)
