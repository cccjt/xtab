import { referencePath } from '../tools/reference-path.mjs'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** 执行实际交付的桌面切换函数；模拟图片拒绝 MP4、视频成功解码。 */
async function applyWallpaper(type: number, thumb: string) {
  const probes: { tag: string; src: string }[] = []
  class Media {
    listeners = new Map<string, () => void>()
    constructor(public tag = 'img') {}
    addEventListener(event: string, callback: () => void) {
      this.listeners.set(event, callback)
    }
    removeEventListener(event: string) {
      this.listeners.delete(event)
    }
    removeAttribute() {}
    load() {}
    set src(src: string) {
      probes.push({ tag: this.tag, src })
      queueMicrotask(() => this.listeners.get(this.tag === 'video' ? 'loadeddata' : src.endsWith('.jpg') ? 'load' : 'error')?.())
    }
  }
  const wallpaper = { type, src: type === 2 ? 'https://test/video.mp4' : 'https://test/image.jpg', thumb }
  const render = vi.fn(),
    save = vi.fn(),
    random = vi.fn(async () => ({ data: 'fallback.jpg' }))
  const context = vm.createContext({
    document: { createElement: (tag: string) => new Media(tag) },
    Image: Media,
    setTimeout,
    clearTimeout,
    nn: render,
    k: () => false,
    V: vi.fn(),
    x: { emit: vi.fn() },
    a: () => ({ value: { wallpaper } }),
    i: () => Promise.resolve({ dToast: vi.fn(), default: vi.fn(), randomWallpaperApi: random, SAVE_CONFIG: save }),
    __vite__mapDeps: () => [],
  })
  // 修复后的共享函数与真实分块一起执行，避免只测独立替身。
  vm.runInContext(readFileSync('native/wallpaper-media.js', 'utf8').replace(/export /g, ''), context)
  const main = readFileSync(referencePath('public/xtab/chunks/main-Cup55hnY.js'), 'utf8')
  vm.runInContext(main.slice(main.indexOf('const an='), main.indexOf(';customElements.define("xtab-wallpaper"')) + ';', context)
  context.element = { classList: { add: vi.fn(), remove: vi.fn() } }
  context.wallpaper = wallpaper
  const result = await vm.runInContext('an(element,wallpaper)', context).then(
    () => 'applied',
    () => 'failed',
  )
  return { result, render, random, save, probes }
}

it.each(['https://test/video.mp4', '', 'https://test/missing.jpg'])('MP4 应用不依赖可解码的图片封面：%s', async (thumb) => {
  const result = await applyWallpaper(2, thumb)
  expect(result.result).toBe('applied')
  expect(result.render).toHaveBeenCalledOnce()
  expect(result.random).not.toHaveBeenCalled()
  expect(result.probes).toEqual([{ tag: 'video', src: 'https://test/video.mp4' }])
})

it('静态图片继续按图片加载后应用', async () => {
  const result = await applyWallpaper(1, 'https://test/image.jpg')
  expect(result.result).toBe('applied')
  expect(result.probes).toEqual([{ tag: 'img', src: 'https://test/image.jpg' }])
})

it.each([
  ['https://test/video.mp4', 'video'],
  ['', 'video'],
  ['https://test/cover.jpg', 'image'],
])('视频列表封面 %s 使用 %s', (thumb, expected) => {
  const code = readFileSync(referencePath('public/xtab/chunks/index-CnFXHz1c.js'), 'utf8')
  const node = (tag: unknown, props: unknown, children: unknown) => ({ tag, props, children })
  const context = vm.createContext({
    Q: (component: unknown) => component,
    m: () => {},
    O: () => ({}),
    f: () => ({ value: false }),
    v: () => {},
    b: () => {},
    h: () => {},
    y: node,
    w: node,
    x: node,
    E: (value: unknown) => value,
    k: (value: unknown) => value,
    C: (value: unknown) => value,
    B: (value: unknown) => value,
    D: (value: unknown) => value,
    _: Object.assign,
    j: () => null,
    K: 'icon',
    X: 'preview',
    N: 'image',
    props: { type: 2, src: 'https://test/video.mp4', thumb },
  })
  vm.runInContext(readFileSync('native/wallpaper-media.js', 'utf8').replace(/export /g, ''), context)
  vm.runInContext(code.slice(code.indexOf('const lo='), code.indexOf(',ro=[{name:')) + ';', context)
  const tree = vm.runInContext('lo.setup(props,{emit(){}})({$attrs:{},$slots:{}},[])', context)
  const preview = tree.children.find((child: any) => child?.props?.class === 'd-figure-preview')
  expect(preview.children[0].tag).toBe(expected)
  expect(preview.children[0].props.src).toBe(expected === 'video' ? 'https://test/video.mp4' : thumb)
})

it.each(['loadeddata', 'error', 'timeout'])('视频探测 %s 后停止下载并释放事件与计时器', async (event) => {
  vi.useFakeTimers()
  const listeners = new Map<string, () => void>()
  const media = {
    addEventListener: (name: string, callback: () => void) => listeners.set(name, callback),
    removeEventListener: (name: string) => listeners.delete(name),
    removeAttribute: vi.fn(),
    load: vi.fn(),
    src: '',
  }
  const context = vm.createContext({ document: { createElement: () => media }, setTimeout, clearTimeout })
  vm.runInContext(readFileSync('native/wallpaper-media.js', 'utf8').replace(/export /g, ''), context)
  const result = vm.runInContext('preloadWallpaper({type:2,src:"video.mp4"})', context).then(
    () => 'ready',
    () => 'failed',
  )
  if (event === 'timeout') await vi.advanceTimersByTimeAsync(30000)
  else listeners.get(event)?.()
  expect(await result).toBe(event === 'loadeddata' ? 'ready' : 'failed')
  expect(media.removeAttribute).toHaveBeenCalledWith('src')
  expect(media.load).toHaveBeenCalledOnce()
  expect(listeners.size).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['https://test/video.mp4', '', 'https://test/cover.jpg'])('桌面视频 poster 只接受独立封面：%s', (thumb) => {
  const video = { poster: 'old.jpg', src: '', removeAttribute: vi.fn() }
  const context = vm.createContext({
    element: { style: {}, querySelector: () => video },
    wallpaper: { type: 2, src: 'https://test/video.mp4', thumb },
  })
  vm.runInContext(readFileSync('native/wallpaper-media.js', 'utf8').replace(/export /g, ''), context)
  const main = readFileSync(referencePath('public/xtab/chunks/main-Cup55hnY.js'), 'utf8')
  vm.runInContext(main.slice(main.indexOf('function nn('), main.indexOf('class on ')) + 'nn(element,wallpaper)', context)
  expect(video.src).toBe('https://test/video.mp4')
  if (thumb.endsWith('.jpg')) expect(video.poster).toBe(thumb)
  else expect(video.removeAttribute).toHaveBeenCalledWith('poster')
})
