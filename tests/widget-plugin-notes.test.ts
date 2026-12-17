import fs from 'node:fs'
import vm from 'node:vm'
import { webcrypto } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { compile, computed, nextTick, ref, watch, type Ref } from 'vue'

const source = fs.readFileSync('plugins/notes/main.js', 'utf8')
const cleanups: (() => void)[] = []
type Note = { id: string; title: string; content: string; fixed: boolean; ct: number; ut: number }
type Snapshot = { version: number; notes: Note[] }
type Account = { id: string; name: string; avatar: string }
type Exposed = {
  view: Ref<string>
  active: Ref<Note>
  notes: Ref<Note[]>
  filtered: Ref<Note[]>
  ready: Ref<boolean>
  error: Ref<string>
  dirty: Ref<boolean>
  search: Ref<string>
  remoteAvailable: Ref<boolean>
  account: Ref<Account | null>
  accountInitial: Ref<string>
  confirmDelete: Ref<Note | null>
  menu: Ref<{ x: number; y: number } | null>
  sourceEditor: Ref<{ selectionStart: number; selectionEnd: number; focus: () => void; setSelectionRange: () => void } | null>
  sourceMode: Ref<boolean>
  editorHost: Ref<object | null>
  toggleSource: () => Promise<void>
  openDetail: () => Promise<void>
  openAccount: () => void
  addNote: () => Promise<void>
  updateTitle: (event: { target: { value: string } }) => void
  updateSource: (event: { target: { value: string } }) => void
  pin: (row: Note) => void
  removeNote: () => void
  persist: () => Promise<void>
  load: () => Promise<void>
  format: (action: string) => Promise<void>
  keydown: (event: { key: string; preventDefault: () => void; stopPropagation: () => void }) => void
}

/** 等待插件异步初始化和逐次保存完成，不用定时等待模拟业务计时。 */
async function settle() {
  await new Promise<void>((resolve) => setImmediate(resolve))
}

/** 执行独立插件脚本，以真实 Vue 响应式模拟公开存储 SDK。 */
async function notesPlugin(
  initial: Snapshot | null = null,
  readError = false,
  user: Account | null = null,
  preferences: { sourceMode: boolean } | null = null,
  preferenceReadError = false,
) {
  let exposed!: Exposed
  let template = ''
  let stored = structuredClone(initial)
  let dispose = () => {}
  let onChange = (_event: { key: string | null; remote: boolean }) => {}
  let onPreferenceChange = (_event: { key: string | null; remote: boolean }) => {}
  let storedPreferences = structuredClone(preferences)
  const getPreferences = vi.fn(async () => {
    if (preferenceReadError) throw Error('preferences unavailable')
    return structuredClone(storedPreferences)
  })
  const setPreferences = vi.fn(async (_key: string, value: { sourceMode: boolean }) => {
    storedPreferences = structuredClone(value)
  })
  const legacyStorage = { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) }
  const stopPreferences = vi.fn()
  const getItem = vi.fn(async () => {
    if (readError) throw Error('read offline')
    return structuredClone(stored)
  })
  const setItem = vi.fn(async (_key: string, value: Snapshot) => {
    stored = structuredClone(value)
  })
  const stopStorage = vi.fn()
  const unmount = vi.fn()
  const loadLibrary = vi.fn(async () => {})
  const setSurfaces = vi.fn()
  const openDetail = vi.fn(async () => {})
  const openAccount = vi.fn(async () => {})
  const getUser = vi.fn(async () => user)
  let editorContent = ''
  const editor = {
    destroy: vi.fn(),
    focus: vi.fn(),
    getMarkdown: () => editorContent,
    setContent: (value: string) => {
      editorContent = value
    },
  }
  vm.runInNewContext(source, {
    root: { clientWidth: 600, clientHeight: 400 },
    crypto: webcrypto,
    xtabNotesEditor: {
      mount: (_host: object, value: string) => {
        editorContent = value
        return editor
      },
    },
    Vue: {
      ref,
      computed,
      watch,
      nextTick,
      createApp: (options: { setup: () => Exposed; template: string }) => {
        template = options.template
        compile(options.template, {
          onError: (error) => {
            throw error
          },
        })
        exposed = options.setup()
        return { mount: vi.fn(), unmount }
      },
    },
    GM_info: { view: 'detail', size: '2x2', theme: 'light', viewport: { width: 1200, height: 800 } },
    GM_setSurfaces: setSurfaces,
    GM_onLayoutChange: () => vi.fn(),
    GM_addStyle: vi.fn(),
    GM_loadLibrary: loadLibrary,
    GM_readFile: vi.fn(async (path: string) => {
      expect(['assets/style.css', 'assets/editor.css', 'assets/editor-utilities.css']).toContain(path)
      return ''
    }),
    GM_storage: legacyStorage,
    GM_cloudStorage: {
      getItem: getPreferences,
      setItem: setPreferences,
      onChange: (callback: typeof onPreferenceChange) => {
        onPreferenceChange = callback
        return stopPreferences
      },
    },
    notesStorage: {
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
    GM_user: getUser,
    GM_openAccount: openAccount,
    GM_openDetail: openDetail,
    GM_closeDetail: vi.fn(async () => {}),
    GM_setDetailFullscreen: vi.fn(async () => {}),
  })
  await settle()
  cleanups.push(() => dispose())
  return {
    exposed,
    template: () => template,
    getItem,
    setItem,
    getUser,
    stored: () => stored,
    change: (event: Parameters<typeof onChange>[0]) => onChange(event),
    stopStorage,
    unmount,
    loadLibrary,
    setSurfaces,
    openDetail,
    openAccount,
    legacyStorage,
    getPreferences,
    setPreferences,
    preferences: () => storedPreferences,
    changePreferences: (event: Parameters<typeof onPreferenceChange>[0]) => onPreferenceChange(event),
    stopPreferences,
    dispose: () => dispose(),
    editorContent: () => editorContent,
  }
}

it('源码编辑偏好通过配置恢复和保存，正文只写入独立数据入口', async () => {
  const plugin = await notesPlugin(null, false, null, { sourceMode: true })
  expect(plugin.exposed.sourceMode.value).toBe(true)
  await plugin.exposed.addNote()
  plugin.exposed.updateSource({ target: { value: '独立正文' } })
  await plugin.exposed.toggleSource()
  await settle()
  expect(plugin.getPreferences).toHaveBeenCalledWith('preferences')
  expect(plugin.setPreferences).toHaveBeenLastCalledWith('preferences', { sourceMode: false })
  expect(plugin.stored()?.notes[0].content).toBe('独立正文')
  expect(plugin.getItem).toHaveBeenCalledWith('notes:v1')
  expect(plugin.setItem).toHaveBeenLastCalledWith('notes:v1', expect.objectContaining({ version: 1 }))
  expect(plugin.legacyStorage.getItem).not.toHaveBeenCalled()
  expect(plugin.legacyStorage.setItem).not.toHaveBeenCalled()
})

it('偏好读取失败或缺失时不写默认值，失败不阻止独立正文保存', async () => {
  const missing = await notesPlugin()
  expect(missing.setPreferences).not.toHaveBeenCalled()
  const plugin = await notesPlugin(null, false, null, { sourceMode: true }, true)
  await plugin.exposed.addNote()
  await plugin.exposed.toggleSource()
  await settle()
  expect(plugin.setPreferences).not.toHaveBeenCalled()
  expect(plugin.preferences()).toEqual({ sourceMode: true })
  expect(plugin.stored()?.notes).toHaveLength(1)
})

it('配置变更只更新编辑偏好，不重读或覆盖正文', async () => {
  const plugin = await notesPlugin()
  await plugin.exposed.addNote()
  plugin.exposed.updateSource({ target: { value: '当前正文' } })
  await settle()
  const reads = plugin.getItem.mock.calls.length
  plugin.getPreferences.mockResolvedValueOnce({ sourceMode: true })
  plugin.changePreferences({ key: 'preferences', remote: false })
  await settle()
  expect(plugin.exposed.sourceMode.value).toBe(true)
  expect(plugin.exposed.active.value.content).toBe('当前正文')
  expect(plugin.getItem).toHaveBeenCalledTimes(reads)
  expect(plugin.setPreferences).not.toHaveBeenCalled()
})

it('迟到的配置读取不会覆盖用户刚切换的编辑偏好', async () => {
  const plugin = await notesPlugin()
  let resolveRead!: (value: { sourceMode: boolean }) => void
  plugin.getPreferences.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveRead = resolve
      }),
  )
  plugin.changePreferences({ key: 'preferences', remote: false })
  await plugin.exposed.toggleSource()
  resolveRead({ sourceMode: false })
  await settle()
  expect(plugin.exposed.sourceMode.value).toBe(true)
  expect(plugin.preferences()).toEqual({ sourceMode: true })
})

it('偏好读取失败后再次切换时重试读取，恢复后仅保存用户的最新偏好', async () => {
  const plugin = await notesPlugin(null, false, null, { sourceMode: false }, true)
  plugin.getPreferences.mockResolvedValueOnce({ sourceMode: false })
  await plugin.exposed.toggleSource()
  await settle()
  expect(plugin.preferences()).toEqual({ sourceMode: true })
  expect(plugin.setPreferences).toHaveBeenCalledTimes(1)
})

it('备忘录详情弹窗宽高较原版各增加 10%', async () => {
  const plugin = await notesPlugin()
  await plugin.exposed.openDetail()
  expect(plugin.openDetail).toHaveBeenCalledWith({ width: 1100, height: 662, header: false, radius: 20, frame: true })
})

it('备忘录启动时加载 ZIP 中的富文本编辑器', async () => {
  const plugin = await notesPlugin()
  expect(plugin.loadLibrary).toHaveBeenCalledWith('assets/editor.js')
})

it('固定备忘录在卡片视图申请桌面浮动区域，取消固定后释放', async () => {
  const plugin = await notesPlugin()
  await plugin.exposed.addNote()
  plugin.exposed.view.value = 'card'
  plugin.exposed.pin(plugin.exposed.active.value)
  await settle()
  expect(plugin.setSurfaces).toHaveBeenLastCalledWith([expect.objectContaining({ x: 90, y: 90, width: 210 })])
  plugin.exposed.pin(plugin.exposed.active.value)
  await settle()
  expect(plugin.setSurfaces).toHaveBeenLastCalledWith([])
})

it('Markdown 源码格式菜单为所选文字加粗并保存', async () => {
  const plugin = await notesPlugin()
  await plugin.exposed.addNote()
  plugin.exposed.updateSource({ target: { value: '牛奶和鸡蛋' } })
  plugin.exposed.sourceMode.value = true
  plugin.exposed.sourceEditor.value = { selectionStart: 0, selectionEnd: 2, focus() {}, setSelectionRange() {} }
  await plugin.exposed.format('bold')
  await settle()
  expect(plugin.exposed.active.value.content).toBe('**牛奶**和鸡蛋')
  expect(plugin.stored()?.notes[0].content).toBe('**牛奶**和鸡蛋')
})

it('图片上传尚未完成时不把临时 blob 地址写入存储，完成后保存数据地址', async () => {
  const plugin = await notesPlugin()
  await plugin.exposed.addNote()
  await settle()
  plugin.exposed.updateSource({ target: { value: '![图](blob:temporary)' } })
  await settle()
  expect(plugin.stored()?.notes[0].content).toBe('')
  expect(plugin.exposed.dirty.value).toBe(true)
  plugin.exposed.updateSource({ target: { value: '![图](data:image/png;base64,AA==)' } })
  await settle()
  expect(plugin.stored()?.notes[0].content).toContain('data:image/png;base64,AA==')
})

it('Esc 先关闭格式菜单或删除确认，只有无弹层时留给宿主关闭详情', async () => {
  const plugin = await notesPlugin()
  await plugin.exposed.addNote()
  const event = { key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn() }
  plugin.exposed.menu.value = { x: 20, y: 20 }
  plugin.exposed.keydown(event)
  expect(plugin.exposed.menu.value).toBeNull()
  expect(event.preventDefault).toHaveBeenCalledTimes(1)
  expect(event.stopPropagation).toHaveBeenCalledTimes(1)
  plugin.exposed.confirmDelete.value = plugin.exposed.active.value
  plugin.exposed.keydown(event)
  expect(plugin.exposed.confirmDelete.value).toBeNull()
  expect(event.preventDefault).toHaveBeenCalledTimes(2)
  expect(event.stopPropagation).toHaveBeenCalledTimes(2)
  plugin.exposed.keydown(event)
  expect(event.preventDefault).toHaveBeenCalledTimes(2)
  expect(event.stopPropagation).toHaveBeenCalledTimes(2)
})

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

it('忽略当前实例保存回执和无关键，避免重读正文干扰编辑', async () => {
  const plugin = await notesPlugin()
  await plugin.exposed.addNote()
  await settle()
  const reads = plugin.getItem.mock.calls.length
  plugin.change({ key: 'notes:v1', remote: false })
  plugin.change({ key: 'unrelated', remote: true })
  await settle()
  expect(plugin.getItem).toHaveBeenCalledTimes(reads)
})

it('独立正文变更刷新详情内容和卡片固定区域，不写回收到的数据', async () => {
  const original: Snapshot = { version: 1, notes: [{ id: 'a', title: '原文', content: '原文', fixed: false, ct: 1, ut: 2 }] }
  const plugin = await notesPlugin(original)
  plugin.exposed.editorHost.value = {}
  await plugin.exposed.toggleSource()
  await settle()
  plugin.getItem.mockResolvedValueOnce({ version: 1, notes: [{ ...original.notes[0], title: '新标题', content: '新正文' }] })
  plugin.change({ key: 'notes:v1', remote: true })
  await settle()
  expect(plugin.exposed.active.value).toMatchObject({ id: 'a', title: '新标题', content: '新正文' })
  expect(plugin.editorContent()).toBe('新正文')
  plugin.exposed.view.value = 'card'
  plugin.getItem.mockResolvedValueOnce({ version: 1, notes: [{ ...original.notes[0], fixed: true }] })
  plugin.change({ key: null, remote: true })
  await settle()
  expect(plugin.setSurfaces).toHaveBeenLastCalledWith([expect.objectContaining({ x: 90, y: 90, width: 210 })])
  expect(plugin.setItem).not.toHaveBeenCalled()
})

it('重复正文通知只校验数据，不替换相同条目影响编辑状态', async () => {
  const original: Snapshot = { version: 1, notes: [{ id: 'a', title: '原文', content: '原文', fixed: false, ct: 1, ut: 2 }] }
  const plugin = await notesPlugin(original)
  const active = plugin.exposed.active.value
  plugin.change({ key: 'notes:v1', remote: true })
  await settle()
  expect(plugin.getItem).toHaveBeenCalledTimes(2)
  expect(plugin.exposed.active.value).toBe(active)
})

it('独立正文通知不覆盖保存失败草稿或尚未完成的写入', async () => {
  const plugin = await notesPlugin()
  await plugin.exposed.addNote()
  await settle()
  plugin.setItem.mockRejectedValueOnce(Error('offline'))
  plugin.exposed.updateSource({ target: { value: '未保存草稿' } })
  await settle()
  const reads = plugin.getItem.mock.calls.length
  plugin.change({ key: 'notes:v1', remote: true })
  await settle()
  expect(plugin.exposed.active.value.content).toBe('未保存草稿')
  expect(plugin.exposed.dirty.value).toBe(true)
  expect(plugin.exposed.remoteAvailable.value).toBe(true)
  expect(plugin.getItem).toHaveBeenCalledTimes(reads)
  let finishSave!: () => void
  plugin.setItem.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finishSave = resolve
      }),
  )
  const save = plugin.exposed.persist()
  plugin.change({ key: 'notes:v1', remote: true })
  expect(plugin.getItem).toHaveBeenCalledTimes(reads)
  finishSave()
  await save
})

it('通知发起的迟到读取不能覆盖期间完成保存的新编辑', async () => {
  const original: Snapshot = { version: 1, notes: [{ id: 'a', title: '原文', content: '原文', fixed: false, ct: 1, ut: 2 }] }
  const plugin = await notesPlugin(original)
  let finishRead!: (value: Snapshot) => void
  plugin.getItem.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRead = resolve
      }),
  )
  plugin.change({ key: 'notes:v1', remote: true })
  plugin.exposed.updateSource({ target: { value: '刚保存的新正文' } })
  await settle()
  finishRead(original)
  await settle()
  expect(plugin.exposed.active.value.content).toBe('刚保存的新正文')
  expect(plugin.exposed.remoteAvailable.value).toBe(true)
})

it('通知读取失败保留现有正文且不写默认值，销毁时取消监听', async () => {
  const original: Snapshot = { version: 1, notes: [{ id: 'a', title: '原文', content: '保留正文', fixed: false, ct: 1, ut: 2 }] }
  const plugin = await notesPlugin(original)
  plugin.getItem.mockRejectedValueOnce(Error('unavailable'))
  plugin.change({ key: 'notes:v1', remote: true })
  await settle()
  expect(plugin.exposed.active.value.content).toBe('保留正文')
  expect(plugin.exposed.error.value).toContain('读取失败')
  expect(plugin.setItem).not.toHaveBeenCalled()
  plugin.dispose()
  expect(plugin.stopStorage).toHaveBeenCalledTimes(1)
  const reads = plugin.getItem.mock.calls.length
  plugin.change({ key: 'notes:v1', remote: true })
  expect(plugin.getItem).toHaveBeenCalledTimes(reads)
})

it('顶部显示当前登录用户的头像与账号', async () => {
  const user = { id: 'u-1', name: '小明', avatar: 'data:image/png;base64,AA==' }
  const plugin = await notesPlugin(null, false, user)
  await settle()
  expect(plugin.getUser).toHaveBeenCalledTimes(1)
  expect(plugin.exposed.account.value).toEqual(user)
  expect(plugin.exposed.accountInitial.value).toBe('小')
  expect(plugin.template()).toContain(':src="account.avatar"')
  expect(plugin.template()).toContain('{{ account.name }}')
})

it('未登录时顶部显示本地保存并可打开账号面板', async () => {
  const plugin = await notesPlugin(null, false, null)
  await settle()
  expect(plugin.exposed.account.value).toBeNull()
  expect(plugin.template()).toContain('本地保存')
  plugin.exposed.openAccount()
  expect(plugin.openAccount).toHaveBeenCalledTimes(1)
})
