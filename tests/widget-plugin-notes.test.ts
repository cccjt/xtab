import fs from 'node:fs'
import vm from 'node:vm'
import { webcrypto } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { computed, nextTick, ref, watch, type Ref } from 'vue'

const source = fs.readFileSync('plugins/notes/main.js', 'utf8')
const cleanups: (() => void)[] = []
type Note = { id: string; title: string; content: string; fixed: boolean; ct: number; ut: number }
type Snapshot = { version: number; notes: Note[] }
type Exposed = {
  active: Ref<Note>
  notes: Ref<Note[]>
  filtered: Ref<Note[]>
  ready: Ref<boolean>
  error: Ref<string>
  dirty: Ref<boolean>
  search: Ref<string>
  remoteAvailable: Ref<boolean>
  confirmDelete: Ref<Note | null>
  addNote: () => Promise<void>
  updateTitle: (event: { target: { value: string } }) => void
  updateSource: (event: { target: { value: string } }) => void
  pin: (row: Note) => void
  removeNote: () => void
  persist: () => Promise<void>
  load: () => Promise<void>
}

/** 等待插件异步初始化和逐次保存完成，不用定时等待模拟业务计时。 */
async function settle() {
  await new Promise<void>((resolve) => setImmediate(resolve))
}

/** 执行独立插件脚本，以真实 Vue 响应式模拟公开存储 SDK。 */
async function notesPlugin(initial: Snapshot | null = null, readError = false) {
  let exposed!: Exposed
  let stored = structuredClone(initial)
  let dispose = () => {}
  let onChange = (_event: { key: string | null; remote: boolean }) => {}
  const getItem = vi.fn(async () => {
    if (readError) throw Error('read offline')
    return structuredClone(stored)
  })
  const setItem = vi.fn(async (_key: string, value: Snapshot) => {
    stored = structuredClone(value)
  })
  const stopStorage = vi.fn()
  const unmount = vi.fn()
  vm.runInNewContext(source, {
    root: { clientWidth: 600, clientHeight: 400 },
    crypto: webcrypto,
    Vue: {
      ref,
      computed,
      watch,
      nextTick,
      createApp: (options: { setup: () => Exposed }) => {
        exposed = options.setup()
        return { mount: vi.fn(), unmount }
      },
    },
    GM_info: { view: 'detail' },
    GM_addStyle: vi.fn(),
    GM_readFile: vi.fn(async (path: string) => {
      expect(path).toBe('assets/style.css')
      return ''
    }),
    GM_cloudStorage: {
      getItem,
      setItem,
      onChange: (callback: typeof onChange) => {
        onChange = callback
        return stopStorage
      },
    },
    GM_onDispose: (callback: () => void) => {
      dispose = callback
    },
    GM_onViewChange: () => vi.fn(),
    GM_openDetail: vi.fn(async () => {}),
  })
  await settle()
  cleanups.push(() => dispose())
  return {
    exposed,
    getItem,
    setItem,
    stored: () => stored,
    change: (event: Parameters<typeof onChange>[0]) => onChange(event),
    stopStorage,
    unmount,
  }
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

it('新增编辑置顶与搜索后，重新运行恢复已保存备忘录', async () => {
  const plugin = await notesPlugin()
  await plugin.exposed.addNote()
  plugin.exposed.updateTitle({ target: { value: '采购计划' } })
  plugin.exposed.updateSource({ target: { value: '**牛奶**\n- 鸡蛋' } })
  plugin.exposed.pin(plugin.exposed.active.value)
  await settle()
  expect(plugin.stored()?.notes[0]).toMatchObject({ title: '采购计划', content: '**牛奶**\n- 鸡蛋', fixed: true })
  plugin.exposed.search.value = '鸡蛋'
  expect(plugin.exposed.filtered.value).toHaveLength(1)
  plugin.exposed.search.value = '不存在的正文'
  expect(plugin.exposed.filtered.value).toHaveLength(0)
  const restarted = await notesPlugin(plugin.stored())
  expect(restarted.exposed.active.value.title).toBe('采购计划')
  expect(restarted.exposed.active.value.content).toBe('**牛奶**\n- 鸡蛋')
})

it('写入失败保留内存草稿，手动重试保存同一份修改', async () => {
  const plugin = await notesPlugin()
  await plugin.exposed.addNote()
  await settle()
  plugin.setItem.mockRejectedValueOnce(Error('offline'))
  plugin.exposed.updateTitle({ target: { value: '未丢失的草稿' } })
  await settle()
  expect(plugin.exposed.dirty.value).toBe(true)
  expect(plugin.exposed.error.value).toContain('保存失败')
  expect(plugin.exposed.active.value.title).toBe('未丢失的草稿')
  expect(plugin.stored()?.notes[0].title).toBe('')
  await plugin.exposed.persist()
  expect(plugin.stored()?.notes[0].title).toBe('未丢失的草稿')
  expect(plugin.exposed.dirty.value).toBe(false)
})

it('读取失败时禁用新增和写入，不覆盖旧数据，读取重试可恢复', async () => {
  const original: Snapshot = { version: 1, notes: [{ id: 'old', title: '旧备忘', content: '', fixed: false, ct: 1, ut: 2 }] }
  const plugin = await notesPlugin(original, true)
  await plugin.exposed.addNote()
  expect(plugin.exposed.ready.value).toBe(false)
  expect(plugin.setItem).not.toHaveBeenCalled()
  expect(plugin.stored()).toEqual(original)
  plugin.getItem.mockResolvedValueOnce(original)
  await plugin.exposed.load()
  expect(plugin.exposed.ready.value).toBe(true)
  expect(plugin.exposed.active.value.title).toBe('旧备忘')
})

it('确认删除后保存空列表，重新运行不会恢复已删除记录', async () => {
  const plugin = await notesPlugin()
  await plugin.exposed.addNote()
  await settle()
  plugin.exposed.confirmDelete.value = plugin.exposed.active.value
  plugin.exposed.removeNote()
  await settle()
  expect(plugin.stored()?.notes).toHaveLength(0)
  const restarted = await notesPlugin(plugin.stored())
  expect(restarted.exposed.notes.value).toHaveLength(0)
})

it('读取远端更新期间继续编辑时，迟到的旧快照不能覆盖当前草稿', async () => {
  const plugin = await notesPlugin()
  await plugin.exposed.addNote()
  await settle()
  const previous = plugin.stored()
  let finishRead!: (value: Snapshot | null) => void
  plugin.getItem.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRead = resolve
      }),
  )
  plugin.change({ key: 'notes:v1', remote: true })
  plugin.exposed.updateTitle({ target: { value: '较新的修改' } })
  finishRead(previous)
  await settle()
  expect(plugin.exposed.active.value.title).toBe('较新的修改')
  expect(plugin.exposed.remoteAvailable.value).toBe(true)
})
