import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { expect, it, vi } from 'vitest'

const key = 'xtab:wallpaper-paint:v1'
const image = 'url("data:image/jpeg;base64,YWJj")'
const cached = { owner: 'guest', source: 'wall.jpg', type: 1, token: 'saved', background: image, color: '#183048', blur: 6, mask: 0.2 }

/** 只执行 HTML 中阻塞解析的本地脚本，模块、后台和 IndexedDB 均尚未启动。 */
function boot(value: unknown = cached, denyStorage = false) {
  const values = new Map([[key, JSON.stringify(value)]])
  const styles = new Map<string, string>()
  const context = vm.createContext({
    window: {},
    document: { documentElement: { style: { setProperty: (name: string, value: string) => styles.set(name, value) } } },
    localStorage: {
      getItem: (name: string) => {
        if (denyStorage) throw Error('storage unavailable')
        return values.get(name) ?? null
      },
      setItem: (name: string, value: string) => values.set(name, value),
      removeItem: (name: string) => values.delete(name),
    },
    crypto: { randomUUID: () => `token-${values.get(key)}` },
    CSS: { supports: () => true },
    // 接管后的预览延迟撤除需要计时器；浏览器中由页面提供。
    setTimeout: (callback: () => void, delay?: number) => setTimeout(callback, delay),
    clearTimeout: (timer?: ReturnType<typeof setTimeout>) => clearTimeout(timer as never),
  })
  const head = readFileSync('newtab.html', 'utf8').split('</head>')[0]!
  for (const tag of head.matchAll(/<script\b([^>]*)><\/script>/g)) {
    if (/\b(type|defer|async)=?/.test(tag[1]!)) continue
    const src = tag[1]!.match(/src="([^"]+)"/)?.[1]
    if (src) vm.runInContext(readFileSync(`public/${src.replace(/^\//, '')}`, 'utf8'), context)
  }
  return { styles, values, context, api: context.window.__XTAB_WALLPAPER_PAINT__ }
}

it('主模块未运行时同步恢复本地壁纸预览、底色与效果', () => {
  const page = boot()
  expect(page.styles.get('--startup-wallpaper')).toBe(image)
  expect(page.styles.get('--startup-color')).toBe('#183048')
  expect(page.styles.get('--startup-blur')).toBe('6px')
  expect(page.styles.get('--startup-mask')).toBe('0.2')
})

it.each([null, { ...cached, background: 'url(https://remote.test/a.jpg)' }, { ...cached, mask: 8 }])(
  '损坏或远程地址预览不会进入首屏',
  (value) => {
    const page = boot(value)
    expect(page.styles.get('--startup-wallpaper')).toBeUndefined()
  },
)

it('存储被禁用仍能完成入口脚本', () => {
  const page = boot(cached, true)
  expect(page.api).toBeDefined()
  expect(page.styles.get('--startup-wallpaper')).toBeUndefined()
})

it('切换账号立即清除旧预览，旧媒体解码结果不能写回', () => {
  const page = boot()
  expect(page.api).toBeDefined()
  const old = page.api.begin('guest', 'wall.jpg', 1)
  const next = page.api.begin('user:2', 'blue', 3)
  expect(page.styles.get('--startup-wallpaper')).toBe('none')
  page.api.save(old, undefined, 'red', 0, 0)
  page.api.save(next, undefined, 'blue', 0, 0)
  expect(JSON.parse(page.values.get(key)!).background).toBe('blue')
})

it('纯色预览保存效果，清缓存后迟到任务不能恢复旧预览', () => {
  const page = boot()
  expect(page.api).toBeDefined()
  const token = page.api.begin('guest', 'linear-gradient(red, blue)', 3)
  page.api.save(token, undefined, 'linear-gradient(red, blue)', 0, 0)
  page.api.effects(token, 12, 0.4)
  expect(JSON.parse(page.values.get(key)!)).toMatchObject({ background: 'linear-gradient(red, blue)', blur: 12, mask: 0.4 })
  page.api.clear()
  page.api.save(token, undefined, 'red', 0, 0)
  expect(page.values.has(key)).toBe(false)
})

it.each([1, 2])('从已解码媒体生成有大小上限的 JPEG，类型 %s', (type) => {
  const page = boot()
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      fillStyle: '',
      fillRect() {},
      drawImage() {},
      getImageData: () => ({ data: [24, 48, 72, 255] }),
    }),
    toDataURL: () => 'data:image/jpeg;base64,YWJj',
  }
  page.context.document.createElement = () => canvas
  const token = page.api.begin('guest', 'large-media', type)
  const media = type === 1 ? { naturalWidth: 3840, naturalHeight: 2160 } : { videoWidth: 3840, videoHeight: 2160 }
  page.api.save(token, media, '', 4, 0.3)
  expect([canvas.width, canvas.height]).toEqual([640, 360])
  expect(JSON.parse(page.values.get(key)!)).toMatchObject({ background: image, color: '#183048', blur: 4, mask: 0.3 })
})

it('跨域媒体不能导出时跳过预览，保留正常壁纸加载路径', () => {
  const page = boot()
  page.context.document.createElement = () => {
    throw Error('tainted canvas')
  }
  const token = page.api.begin('guest', 'remote-media', 1)
  expect(() => page.api.save(token, { naturalWidth: 1920, naturalHeight: 1080 }, '', 0, 0)).not.toThrow()
  expect(JSON.parse(page.values.get(key)!).background).toBe('')
})

it('真实媒体接管后延迟撤去预览，效果修改仅更新下次启动缓存', () => {
  vi.useFakeTimers()
  try {
    const page = boot()
    const token = page.api.begin('guest', 'wall.jpg', 1)
    page.api.hide()
    // 真实壁纸淡入期间继续用预览垫底，避免交接瞬间露底色。
    expect(page.styles.get('--startup-wallpaper')).toBe(image)
    expect(page.styles.get('--startup-color')).toBe('#183048')
    page.api.effects(token, 8, 0.5)
    expect(page.styles.get('--startup-mask')).toBe('0.2')
    vi.advanceTimersByTime(700)
    expect(page.styles.get('--startup-wallpaper')).toBe('none')
    expect(JSON.parse(page.values.get(key)!)).toMatchObject({ background: image, blur: 8, mask: 0.5 })
    page.api.show()
    expect(page.styles.get('--startup-wallpaper')).toBe(image)
    expect(page.styles.get('--startup-mask')).toBe('0.5')
  } finally {
    vi.useRealTimers()
  }
})

it('远程封面可直接用于首帧，且不覆盖已生成的本地缩略图', () => {
  const page = boot()
  const token = page.api.begin('guest', 'video.mp4', 2)
  page.api.cover(token, 'https://api.ycwlsoft.com/xtab/wallpapers/official/cover/abc')
  const saved = JSON.parse(page.values.get(key)!)
  expect(saved.background).toBe('url("https://api.ycwlsoft.com/xtab/wallpapers/official/cover/abc")')
  expect(page.styles.get('--startup-wallpaper')).toBe(saved.background)
  page.api.cover(token, 'http://remote.test/cover.jpg')
  expect(JSON.parse(page.values.get(key)!).background).toBe(saved.background)
})

it('已有本地缩略图时忽略远程封面，迟到封面不会覆盖首帧画面', () => {
  const page = boot()
  const token = page.api.begin('guest', 'wall.jpg', 1)
  page.api.cover(token, 'https://api.ycwlsoft.com/cover/abc')
  expect(JSON.parse(page.values.get(key)!).background).toBe(image)
})
