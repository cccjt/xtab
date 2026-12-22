import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { createDesktop, type Desktop } from '../src/native-model'
import { isLayoutLocked, setLayoutLocked } from '../src/desktop/layout-lock'

it('布局锁定默认关闭，开关写入 baseConfig.icon 并保留其他图标配置', () => {
  const desktop = createDesktop()
  desktop.baseConfig.icon = { autoSort: false, iconSize: 72 as any }
  expect(isLayoutLocked(desktop)).toBe(false)
  setLayoutLocked(desktop, true)
  expect(isLayoutLocked(desktop)).toBe(true)
  expect(desktop.baseConfig.icon).toEqual({ autoSort: false, iconSize: 72, lockLayout: true })
  setLayoutLocked(desktop, false)
  expect(isLayoutLocked(desktop)).toBe(false)
  expect((desktop.baseConfig.icon as Record<string, unknown>).lockLayout).toBe(false)
})

it('缺少图标配置时自动补出对象，旧快照的字符串值不视为锁定', () => {
  const bare = { baseConfig: {} } as Desktop
  expect(isLayoutLocked(bare)).toBe(false)
  setLayoutLocked(bare, true)
  expect(isLayoutLocked(bare)).toBe(true)
  expect(isLayoutLocked({ baseConfig: { icon: { lockLayout: 'true' } } } as unknown as Desktop)).toBe(false)
})

it('桌面右键菜单提供锁定/解锁布局，入口菜单禁用移动与修改尺寸', () => {
  const shell = readFileSync('src/desktop/DesktopShell.vue', 'utf8')
  expect(shell).toContain("key: 'toggle-lock'")
  expect(shell).toContain("label: layoutLocked.value ? '解锁布局' : '锁定布局'")
  expect(shell).toContain("icon: layoutLocked.value ? 'unlock' : 'lock'")
  expect(shell).toContain("const lockHint = layoutLocked.value ? '布局已锁定，解锁后可移动或修改尺寸' : undefined")
  expect(shell).toContain("const move: DesktopMenuItem = { key: 'move', label: '移动', disabled: layoutLocked.value, title: lockHint }")
  expect(shell).toContain(
    "const resize: DesktopMenuItem = { key: 'resize', label: '修改尺寸', disabled: layoutLocked.value, title: lockHint }",
  )
  expect(shell).toContain("const locked = !layoutLocked.value")
  expect(shell).toContain('commit((desktop) => setLayoutLocked(desktop, locked))')
})

it('锁定期间禁用全部手工移动与改尺寸入口', () => {
  const shell = readFileSync('src/desktop/DesktopShell.vue', 'utf8')
  // 网格拖拽与自由布局像素拖拽均不启动。
  expect(shell).toContain('const roots = layoutLocked.value ? [] :')
  expect(shell).toContain(
    "enabled: () => layoutMode.value === 'sparse' && viewMode.value === 'widget' && !layoutLocked.value && !props.blocked",
  )
  // 框选整组拖动、尺寸手柄和整组落下提交都被拦截。
  expect(shell).toContain('locked: () => layoutLocked.value')
  expect(shell).toContain('!layoutLocked.value && commit((desktop) => {')
  expect(shell).toContain('if (props.blocked || layoutLocked.value || entryResize || dragId.value')
  expect(shell).toContain('if (layoutLocked.value) return false')
  // 图标编辑不覆盖已有尺寸，尺寸输入框也禁用。
  expect(shell).toContain("if (typeof size !== 'string' || layoutLocked.value) return")
  expect(shell).toContain(':size-locked="layoutLocked"')
  const dialog = readFileSync('src/desktop/DesktopIconDialog.vue', 'utf8')
  expect(dialog).toContain('sizeLocked: Boolean')
  expect(dialog).toContain('disabled: locked')
  expect(dialog).toContain("locked ? '布局已锁定，解锁后可修改尺寸' : undefined")
  // 组件编辑器保存脚本时不覆盖锁定卡片的既有尺寸。
  const addDialog = readFileSync('src/desktop/DesktopAddDialog.vue', 'utf8')
  expect(addDialog).toContain("import { isLayoutLocked } from './layout-lock'")
  expect(addDialog).toContain('if (item.size !== size && !isLayoutLocked(next)) {')
})

it('锁定状态跟随快照同步时结束进行中的拖动、改尺寸与选择', () => {
  const shell = readFileSync('src/desktop/DesktopShell.vue', 'utf8')
  expect(shell).toContain('watch(layoutLocked, (locked) => {')
  expect(shell).toContain('cancelEntryResize()')
  expect(shell).toContain('disposeSelection?.clear()')
})
