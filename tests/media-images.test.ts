import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, nextTick, ref, type Ref } from 'vue'
import { useMediaImages } from '../src/desktop/media-images'
import { resolveMediaAsset } from '../src/media-assets'
import { resolveRemoteMedia } from '../src/remote-media-cache'

vi.mock('../src/media-assets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/media-assets')>()),
  isRemoteMedia: (path: string) => /^(\/media\/|\/xtab\/|chrome-extension:)/.test(path),
  resolveMediaAsset: vi.fn(async (path: string) => 'blob:' + path),
}))
vi.mock('../src/remote-media-cache', () => ({ resolveRemoteMedia: vi.fn(async (path: string) => 'blob:' + path) }))

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((stop) => stop())
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
/** 运行真实组合函数与 Vue 作用域，只替换磁盘/网络边界。 */
async function mount(paths: string[], owner = ref('guest')) {
  const sources = ref(paths)
  let images!: Ref<Record<string, string>>
  const renderer = createRenderer<object, object>({
    createElement: () => ({}),
    createComment: () => ({}),
    createText: () => ({}),
    setText() {},
    setElementText() {},
    patchProp() {},
    insert() {},
    remove() {},
    parentNode: () => null,
    nextSibling: () => null,
    insertStaticContent: () => [{}, {}],
  })
  const app = renderer.createApp({
    setup() {
      images = useMediaImages(() => sources.value)
      return () => null
    },
  })
  app.provide('xtab-media-owner', owner)
  app.mount({})
  cleanups.push(() => app.unmount())
  await flush()
  return { sources, images, owner }
}
/** 连续刷新异步读取及 Vue watcher，测试不依赖网络与真实计时。 */
async function flush() {
  for (let n = 0; n < 6; n++) await nextTick()
}

it('单张媒体更新只重读引用该图片的图标，外部地址查询参数不合并', async () => {
  vi.stubGlobal('window', new EventTarget())
  const first = await mount(['https://example.test/icon?v=1'])
  await mount(['https://example.test/icon?v=2'])
  vi.mocked(resolveRemoteMedia).mockClear()
  window.dispatchEvent(new CustomEvent('xtab:media-updated', { detail: { source: 'https://example.test/icon?v=1' } }))
  await flush()
  expect(resolveRemoteMedia).toHaveBeenCalledExactlyOnceWith('https://example.test/icon?v=1', 'guest')
  expect(first.images.value['https://example.test/icon?v=1']).toBe('blob:https://example.test/icon?v=1')
})

it('无关更新不会丢弃在途图片，匹配更新仍能切换已显示地址', async () => {
  vi.stubGlobal('window', new EventTarget())
  let finish!: (value: string) => void
  vi.mocked(resolveRemoteMedia).mockImplementationOnce(
    () =>
      new Promise((done) => {
        finish = done
      }),
  )
  const view = await mount(['https://example.test/slow'])
  window.dispatchEvent(new CustomEvent('xtab:media-updated', { detail: { source: 'https://example.test/other' } }))
  finish('blob:loaded')
  await flush()
  expect(resolveRemoteMedia).toHaveBeenCalledTimes(1)
  expect(view.images.value['https://example.test/slow']).toBe('blob:loaded')
  vi.mocked(resolveRemoteMedia).mockResolvedValueOnce('blob:updated')
  window.dispatchEvent(new CustomEvent('xtab:media-updated', { detail: { source: 'https://example.test/slow' } }))
  await flush()
  expect(view.images.value['https://example.test/slow']).toBe('blob:updated')
})

it('静态素材通知匹配旧路径和自身扩展地址，全局通知及联网仍刷新', async () => {
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('location', { protocol: 'chrome-extension:', host: 'self' })
  await mount(['/xtab/offline/a.png', 'chrome-extension://self/media/offline/a.png'])
  await mount(['/media/offline/b.png'])
  vi.mocked(resolveMediaAsset).mockClear()
  window.dispatchEvent(new CustomEvent('xtab:media-updated', { detail: { source: '/media/offline/a.png' } }))
  await flush()
  expect(resolveMediaAsset).toHaveBeenCalledTimes(2)
  window.dispatchEvent(new Event('xtab:media-updated'))
  await flush()
  expect(resolveMediaAsset).toHaveBeenCalledTimes(5)
  window.dispatchEvent(new Event('online'))
  await flush()
  expect(resolveMediaAsset).toHaveBeenCalledTimes(8)
})

it('同一面板局部更新不会重读或丢弃其他正在加载的图片', async () => {
  vi.stubGlobal('window', new EventTarget())
  let finish!: (value: string) => void
  vi.mocked(resolveRemoteMedia).mockImplementationOnce(
    () =>
      new Promise((done) => {
        finish = done
      }),
  )
  const view = await mount(['https://example.test/slow', 'https://example.test/fast'])
  vi.mocked(resolveRemoteMedia).mockClear()
  vi.mocked(resolveRemoteMedia).mockResolvedValueOnce('blob:new-fast')
  window.dispatchEvent(new CustomEvent('xtab:media-updated', { detail: { source: 'https://example.test/fast' } }))
  finish('blob:slow')
  await flush()
  expect(resolveRemoteMedia).toHaveBeenCalledExactlyOnceWith('https://example.test/fast', 'guest')
  expect(view.images.value).toEqual({ 'https://example.test/slow': 'blob:slow', 'https://example.test/fast': 'blob:new-fast' })
})

it('账号切换与图片移除后，迟到的旧读取不能恢复旧图片', async () => {
  vi.stubGlobal('window', new EventTarget())
  let finishOld!: (value: string) => void
  let finishRemoved!: (value: string) => void
  vi.mocked(resolveRemoteMedia).mockImplementationOnce(
    () =>
      new Promise((done) => {
        finishOld = done
      }),
  )
  const view = await mount(['https://example.test/icon'])
  vi.mocked(resolveRemoteMedia).mockResolvedValueOnce('blob:new-owner')
  view.owner.value = 'new-owner'
  await flush()
  finishOld('blob:old-owner')
  await flush()
  expect(view.images.value['https://example.test/icon']).toBe('blob:new-owner')
  vi.mocked(resolveRemoteMedia).mockImplementationOnce(
    () =>
      new Promise((done) => {
        finishRemoved = done
      }),
  )
  view.sources.value = ['https://example.test/removed']
  await flush()
  view.sources.value = []
  await flush()
  finishRemoved('blob:removed')
  await flush()
  expect(view.images.value).toEqual({})
})

it('组件卸载后停止监听并忽略在途读取', async () => {
  vi.stubGlobal('window', new EventTarget())
  let finish!: (value: string) => void
  vi.mocked(resolveRemoteMedia).mockImplementationOnce(
    () =>
      new Promise((done) => {
        finish = done
      }),
  )
  const view = await mount(['https://example.test/icon'])
  cleanups.pop()!()
  window.dispatchEvent(new Event('online'))
  window.dispatchEvent(new Event('xtab:media-updated'))
  finish('blob:late')
  await flush()
  expect(resolveRemoteMedia).toHaveBeenCalledTimes(1)
  expect(view.images.value['https://example.test/icon']).toBe('')
})
