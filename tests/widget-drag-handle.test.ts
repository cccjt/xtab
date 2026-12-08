import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

// 运行真实手柄桥接逻辑，确保浮层拖动仍使用原网格实例与组件节点。
function setup() {
  const source = readFileSync('native/widget-drag.js', 'utf8')
    .replace(/^import[^\n]+\n/gm, '')
    .replace('export function', 'function')
  let move: any
  const calls: any[] = []
  const item = { getAttribute: (): string | null => null, closest: () => ({ dataset: { dragroot: 'home' } }) }
  const grid = { instance: { id: 'home' } },
    binding = {
      draggable(options: any) {
        move = options.listeners.start
        return this
      },
      unset() {
        calls.push('unset')
      },
    }
  const bind = vm.runInNewContext(source + ';bindWidgetDrag', {
    widgetInteract: () => binding,
    gridDraggableState: { interactions: { home: grid } },
  })
  const dispose = bind({}, () => ({ closest: () => item }))
  const interaction = { stop: () => calls.push('stop'), start: (...args: any[]) => calls.push(args) }
  return { move, calls, item, grid, dispose, interaction }
}
it('引擎确认拖动后，浮层手柄交接到所属网格原组件', () => {
  const r = setup()
  expect(r.calls).toHaveLength(0)
  r.move({ interaction: r.interaction })
  expect(r.calls).toEqual(['stop', [{ name: 'drag' }, r.grid.instance, r.item]])
})
it('禁用图标不会启动网格拖动，卸载释放监听', () => {
  const r = setup()
  r.item.getAttribute = () => 'false'
  r.move({ interaction: r.interaction })
  expect(r.calls).toEqual(['stop'])
  r.dispose()
  expect(r.calls).toEqual(['stop', 'unset'])
})
