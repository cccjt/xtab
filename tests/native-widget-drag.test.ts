import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { isNativeWidgetDragControl, NATIVE_WIDGET_DRAG_IGNORE } from '../src/desktop/native-widget-drag'

/** 生成带选择器匹配链的指针目标；closest 按选择器列表判断是否命中国际控件。 */
function targetInside(match: string | null) {
  return {
    closest: (selector: string) => (match && selector.includes(match) ? { selector } : null),
  } as unknown as EventTarget
}

it('时钟/搜索的交互控件独占按下，空白与表单区域留给拖拽', () => {
  expect(NATIVE_WIDGET_DRAG_IGNORE).toContain('input')
  expect(NATIVE_WIDGET_DRAG_IGNORE).toContain('button')
  expect(NATIVE_WIDGET_DRAG_IGNORE).toContain('[role="button"]')
  expect(NATIVE_WIDGET_DRAG_IGNORE).toContain('.se-clear')
  expect(NATIVE_WIDGET_DRAG_IGNORE).toContain('.se-dropdown')
  for (const match of ['input', 'button', '[role="button"]', '[role="checkbox"]', '.se-clear', '.se-dropdown'])
    expect(isNativeWidgetDragControl(targetInside(match))).toBe(true)
  for (const match of [null, '.se-form', '.search-root', '.clock', '.native-official-widget'])
    expect(isNativeWidgetDragControl(targetInside(match))).toBe(false)
  expect(isNativeWidgetDragControl(null)).toBe(false)
})

it('原生组件只在交互控件上阻止按下冒泡，不再全局拦截卡片拖动', () => {
  const source = readFileSync(new URL('../src/desktop/NativeOfficialWidget.vue', import.meta.url), 'utf8')
  expect(source).not.toContain('@pointerdown.stop')
  expect(source).toContain('@pointerdown="onPointerDown"')
  expect(source).toContain("isNativeWidgetDragControl(event.target)")
  expect(source).toContain('@click.stop')
  expect(source).toContain('@keydown.stop')
})

it('选中官方内置组件后整卡让出指针，与脚本卡片选中拖动一致', () => {
  const css = readFileSync(new URL('../src/desktop/shell.css', import.meta.url), 'utf8')
  expect(css).toMatch(/\.app-item\[data-xtab-selected='true'\] \.native-official-widget\s*\{\s*pointer-events:\s*none;\s*\}/)
  expect(css).toMatch(/\.app-item\[data-xtab-selected='true'\] \.xtab-script-widget iframe\s*\{\s*pointer-events:\s*none;\s*\}/)
})
