import { expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

const scope = vm.createContext({})
vm.runInContext(fs.readFileSync('native/notes-surfaces.js', 'utf8').replaceAll('export function', 'function'), scope)
it('便签仅占据卡片和浮窗矩形，不覆盖它们之间的桌面', () => {
  const clip = scope.notesClipPath({ left: 10, top: 20, right: 110, bottom: 120 }, [{ x: 300, y: 100, width: 380, height: 420 }], 1000, 700)
  expect(clip).toBe('path("M10 20H110V120H10ZM300 100H680V520H300Z")')
})
it('跨屏拖动按视口限界，丢弃非数值、负尺寸与屏外区域', () => {
  const clip = scope.notesClipPath(
    null,
    [
      { x: -10, y: -20, width: 100, height: 100 },
      { x: 900, y: 650, width: 200, height: 100 },
      { x: 1, y: 2, width: -5, height: 4 },
      { x: NaN, y: 0, width: 20, height: 20 },
      { x: 2000, y: 0, width: 20, height: 20 },
    ],
    1000,
    700,
  )
  expect(clip).toBe('path("M0 0H90V80H0ZM900 650H1000V700H900Z")')
  expect(scope.notesClipPath(null, [], 1000, 700)).toBe('inset(100%)')
})
