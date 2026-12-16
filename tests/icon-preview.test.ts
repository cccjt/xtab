import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearDesktopCache } from '../src/desktop/settings-reset'
import {
  beginIconPreview,
  saveIconPreview,
  reconcileIconPreviews,
  sweepIconPreviews,
  clearIconPreviews,
  createIconPreviewSession,
  ICON_PREVIEW_PREFIX,
  renderIconPreview,
} from '../src/desktop/icon-preview'

afterEach(() => vi.unstubAllGlobals())

let values: Map<string, string>
const png = 'data:image/png;base64,aGVsbG8='
beforeEach(() => {
  values = new Map()
  vi.stubGlobal('localStorage', {
    get length() {
      return values.size
    },
    key: (i: number) => [...values.keys()][i],
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  })
})
const desktop = (src = '/media/a.svg') => ({ navConfig: [{ children: [{ type: 'folder', children: [{ id: 'a', type: 'icon', src }] }] }] })

it('照片缩略图超限时等比缩小，解码任务取消释放图片与计时器', async () => {
  const nodes: any[] = [],
    sizes: number[][] = []
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 512
      naturalHeight = 256
      onload: any
      onerror: any
      src = ''
      constructor() {
        nodes.push(this)
      }
      removeAttribute() {
        this.src = ''
      }
    },
  )
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage: () => sizes.push([canvas.width, canvas.height]) }),
    toDataURL: () => (canvas.width > 128 ? png + 'A'.repeat(40_000) : png),
  }
  vi.stubGlobal('document', { createElement: () => canvas })
  const first = new AbortController(),
    image = renderIconPreview('blob:photo', first.signal)
  nodes[0].onload()
  expect(await image).toBe(png)
  expect(sizes).toEqual([
    [256, 128],
    [128, 64],
  ])
  expect(nodes[0].src).toBe('')
  const second = new AbortController(),
    cancelled = renderIconPreview('blob:next', second.signal)
  second.abort()
  expect(await cancelled).toBe('')
  expect(nodes[1].onload).toBeNull()
})

it('同步恢复首屏，按账号/实例/来源隔离，只保存有限 PNG 图片', () => {
  const record = beginIconPreview('guest', 'a', '/media/a.svg')
  expect(saveIconPreview(record, png)).toBe(true)
  expect(beginIconPreview('guest', 'a', '/media/a.svg').image).toBe(png)
  expect(beginIconPreview('other', 'a', '/media/a.svg').image).toBe('')
  expect(saveIconPreview(record, 'data:image/svg+xml,<script/>')).toBe(false)
  expect(beginIconPreview('guest', 'a', '/media/b.svg').image).toBe('')
  expect(saveIconPreview(record, png)).toBe(false)
})
it('删除未生成预览的图标、改来源、重置均拒绝迟到写回，包含隐藏文件夹', () => {
  const pending = beginIconPreview('guest', 'a', '/media/a.svg')
  reconcileIconPreviews('guest', { navConfig: [] })
  expect(saveIconPreview(pending, png)).toBe(false)
  const next = beginIconPreview('guest', 'a', '/media/a.svg')
  saveIconPreview(next, png)
  reconcileIconPreviews('guest', desktop())
  expect(beginIconPreview('guest', 'a', '/media/a.svg').image).toBe(png)
  reconcileIconPreviews('guest', desktop('/media/b.svg'))
  expect(saveIconPreview(next, png)).toBe(false)
  clearIconPreviews()
  expect(values.size).toBe(0)
})

it('桌面重置入口清除图标预览并拒绝迟到写回，不删除无关数据', async () => {
  const lease = beginIconPreview('user:1', 'a', 'src')
  saveIconPreview(lease, png)
  values.set('unrelated-settings', 'keep')
  const remove = vi.fn(async () => {})
  await clearDesktopCache('1', remove)
  expect([...values.keys()]).toEqual(['unrelated-settings'])
  expect(saveIconPreview(lease, png)).toBe(false)
  expect(remove.mock.calls.flat()).toContain('user:1')
})
it('预览和待生成记录统一受条数/总量/TTL限制，损坏和存储拒绝不影响显示', () => {
  for (let i = 0; i < 160; i++) saveIconPreview(beginIconPreview('guest', String(i), 'src'), png + 'A'.repeat(30_000))
  expect(values.size).toBeLessThanOrEqual(128)
  expect([...values.values()].reduce((n, v) => n + v.length, 0)).toBeLessThanOrEqual(1024 * 1024)
  values.set(ICON_PREVIEW_PREFIX + 'broken', '{')
  sweepIconPreviews(Date.now() + 8 * 86400_000)
  expect(values.size).toBe(0)
  vi.stubGlobal('localStorage', {
    getItem() {
      throw Error('denied')
    },
    setItem() {
      throw Error('denied')
    },
    get length() {
      throw Error('denied')
    },
  })
  expect(() => beginIconPreview('guest', 'a', 'src')).not.toThrow()
})
it('背景解码期间保持缓存，内容相同不切换图片，销毁/改来源取消任务', async () => {
  saveIconPreview(beginIconPreview('guest', 'a', 'src'), png)
  const changed = vi.fn(),
    pending: { resolve: (v: string) => void; signal: AbortSignal }[] = []
  const load = vi.fn((_url: string, signal: AbortSignal) => new Promise<string>((resolve) => pending.push({ resolve, signal })))
  const session = createIconPreviewSession(changed, load)
  session.update('guest', 'a', 'src', 'blob:first')
  expect(changed).toHaveBeenLastCalledWith(png)
  pending[0]!.resolve(png)
  await Promise.resolve()
  expect(changed).toHaveBeenCalledTimes(1)
  session.update('guest', 'a', 'src', 'blob:second')
  session.update('guest', 'a', 'new', 'blob:new')
  expect(pending[1]!.signal.aborted).toBe(true)
  pending[1]!.resolve(png)
  await Promise.resolve()
  expect(beginIconPreview('guest', 'a', 'new').image).toBe('')
  session.dispose()
  expect(pending[2]!.signal.aborted).toBe(true)
  pending[2]!.resolve(png)
  await Promise.resolve()
  expect(beginIconPreview('guest', 'a', 'new').image).toBe('')
})

it('原图解码成功但无法生成小预览时显示新原图并清除旧图，暂时无地址取消旧任务', async () => {
  saveIconPreview(beginIconPreview('guest', 'a', 'src'), png)
  const changed = vi.fn(),
    pending: { resolve: (v: string) => void; signal: AbortSignal }[] = []
  const session = createIconPreviewSession(changed, (_url, signal) => new Promise((resolve) => pending.push({ resolve, signal })))
  session.update('guest', 'a', 'src', 'blob:new')
  pending[0]!.resolve('blob:new')
  await Promise.resolve()
  expect(changed).toHaveBeenLastCalledWith('blob:new')
  expect(beginIconPreview('guest', 'a', 'src').image).toBe('')
  session.update('guest', 'a', 'src', 'blob:loading')
  session.update('guest', 'a', 'src', '')
  expect(pending[1]!.signal.aborted).toBe(true)
  session.dispose()
})
