import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { expect, it, vi } from 'vitest'

// 直接执行交付用的桥接源码，确保续期与比较规则和浏览器实际运行一致。
const bridge = readFileSync('native/bridge.js', 'utf8')
const code = bridge.slice(bridge.indexOf('const officialMedia='), bridge.indexOf('// 获取完整便签'))
const id = '0123456789abcdef0123456789abcdef'
const url = (kind: string, query: string) => `https://api.ycwlsoft.com/xtab/wallpapers/official/${kind}/${id}${query}`

function load(callService: ReturnType<typeof vi.fn>) {
  const context = vm.createContext({ callService })
  vm.runInContext(code, context)
  return context
}

/** 构造一份带官方壁纸的桌面快照。 */
function snapshot(src: string, thumb: string) {
  return { schemaVersion: 2, baseConfig: { wallpaper: { type: '2', name: '官方壁纸', src, thumb } }, navConfig: [], storage: {}, notes: [] }
}

it('旧桌面刷新缓存缺失且签名过期也只读本地，不单独解析云端壁纸配置', async () => {
  const callService = vi.fn().mockResolvedValue(null)
  const context = load(callService)
  const original = snapshot(url('media', '?e=1'), url('cover', '?e=1'))
  context.snapshot = structuredClone(original)
  await vm.runInContext('prepareWallpaper(snapshot)', context)
  expect(callService.mock.calls.map(([service, params]) => [service, params.action])).toEqual([['wallpaperCache', 'read']])
  expect(vm.runInContext('restoreWallpaper(snapshot)', context)).toEqual(original)
})

it('官方地址过期不向单独接口领取新配置，仅使用显示兜底并保留原配置', async () => {
  const callService = vi.fn(async () => ({ url: url('media', '?e=999&f=fp&s=new'), thumb: url('cover', '?e=999&f=fp&s=new') }))
  const context = load(callService)
  context.snapshot = snapshot(url('media', '?e=1&f=fp&s=old'), url('cover', '?e=1&f=fp&s=old'))
  await vm.runInContext('renewWallpaper(snapshot)', context)
  expect(callService).not.toHaveBeenCalled()
  const wallpaper = (context.snapshot as { baseConfig: { wallpaper: { src: string; thumb: string } } }).baseConfig.wallpaper
  expect(wallpaper.src).toBe('/xtab/assets/startup-wallpaper.svg')
  expect(wallpaper.thumb).toBe('/xtab/assets/startup-wallpaper.svg')
  expect(vm.runInContext('restoreWallpaper(snapshot).baseConfig.wallpaper.src', context)).toBe(url('media', '?e=1&f=fp&s=old'))
})

it('签名仍有效时不额外请求，非官方壁纸不触发续期', async () => {
  const callService = vi.fn()
  const context = load(callService)
  const expires = Math.floor(Date.now() / 1000) + 1800
  context.snapshot = snapshot(url('media', '?e=' + expires + '&f=fp&s=ok'), url('cover', '?e=' + expires + '&f=fp&s=ok'))
  await vm.runInContext('renewWallpaper(snapshot)', context)
  context.snapshot = snapshot('https://www.bing.com/th?id=1', 'https://www.bing.com/th?id=1')
  await vm.runInContext('renewWallpaper(snapshot)', context)
  expect(callService).not.toHaveBeenCalled()
})

it('续期失败显示本地静态壁纸，不再把过期封面与视频交给浏览器', async () => {
  const callService = vi.fn(async () => {
    throw Error('离线')
  })
  const context = load(callService)
  const src = url('media', '?e=1&f=fp&s=old')
  context.snapshot = snapshot(src, '')
  await expect(vm.runInContext('renewWallpaper(snapshot)', context)).resolves.toBeUndefined()
  expect((context.snapshot as { baseConfig: { wallpaper: unknown } }).baseConfig.wallpaper).toMatchObject({
    type: 1,
    src: '/xtab/assets/startup-wallpaper.svg',
    thumb: '/xtab/assets/startup-wallpaper.svg',
  })
})

it('兜底只影响显示，捕获其他编辑时保留原壁纸，用户选新壁纸后按新选择保存', async () => {
  const context = load(vi.fn().mockRejectedValue(Error('403')))
  const original = snapshot(url('media', '?e=1&s=old'), url('cover', '?e=1&s=old'))
  context.snapshot = structuredClone(original)
  await vm.runInContext('renewWallpaper(snapshot)', context)
  const saved = vm.runInContext('restoreWallpaper(snapshot)', context)
  expect(saved).toEqual(original)
  expect((context.snapshot as typeof original).baseConfig.wallpaper.src).toBe('/xtab/assets/startup-wallpaper.svg')
  ;(context.snapshot as typeof original).baseConfig.wallpaper.src = 'https://www.bing.com/new.jpg'
  expect(vm.runInContext('restoreWallpaper(snapshot)', context)).toBe(context.snapshot)
})

it('续期返回空数据时也使用本地壁纸，且保留用户调整的遮罩', async () => {
  const context = load(vi.fn().mockResolvedValue({}))
  context.snapshot = snapshot(url('media', '?e=1'), url('cover', '?e=1'))
  await vm.runInContext('renewWallpaper(snapshot)', context)
  vm.runInContext('snapshot.baseConfig.wallpaper.mask=0.4', context)
  expect(vm.runInContext('restoreWallpaper(snapshot).baseConfig.wallpaper', context)).toMatchObject({
    src: url('media', '?e=1'),
    mask: 0.4,
  })
  expect((context.snapshot as ReturnType<typeof snapshot>).baseConfig.wallpaper.src).toBe('/xtab/assets/startup-wallpaper.svg')
})

it('真实桌面捕获发送原壁纸选择，不把临时兜底保存到宿主', async () => {
  const context = load(vi.fn().mockRejectedValue(Error('403')))
  const original = snapshot(url('media', '?e=1'), url('cover', '?e=1'))
  context.snapshot = structuredClone(original)
  await vm.runInContext('renewWallpaper(snapshot)', context)
  const send = vi.fn()
  Object.assign(context, {
    ready: true,
    capturing: false,
    again: false,
    allowed: [],
    notesTable: null,
    last: '',
    version: 7,
    send,
    localStorage: { getItem: (key: string) => JSON.stringify((context.snapshot as Record<string, unknown>)[key]) },
  })
  vm.runInContext(bridge.slice(bridge.indexOf('async function capture('), bridge.indexOf('// 自有账号入口')), context)
  await vm.runInContext('capture()', context)
  expect(send).toHaveBeenCalledWith({ type: 'xtab:change', snapshot: original, version: 7 })
})

it('比较桌面时忽略签名参数，续期不会被当成用户编辑', () => {
  const context = load(vi.fn())
  context.snapshot = snapshot(url('media', '?e=1&f=fp&s=old'), url('cover', '?e=1&f=fp&s=old'))
  const stripped = vm.runInContext('signatureFree(snapshot)', context) as { baseConfig: { wallpaper: { src: string; thumb: string } } }
  expect(stripped.baseConfig.wallpaper.src).toBe(url('media', ''))
  expect(stripped.baseConfig.wallpaper.thumb).toBe(url('cover', ''))
  // 其他字段原样保留，普通壁纸不产生新对象。
  context.plain = { baseConfig: { wallpaper: { src: 'https://www.bing.com/th?id=1', thumb: '' } } }
  expect(vm.runInContext('signatureFree(plain)', context)).toBe(context.plain)
})

it('启动优先使用持久壁纸，过期签名不续期，捕获时还原云端地址', async () => {
  const callService = vi.fn().mockResolvedValue({ src: 'blob:local-media', thumb: 'blob:local-cover' })
  const context = load(callService)
  const original = snapshot(url('media', '?e=1'), url('cover', '?e=1'))
  context.snapshot = structuredClone(original)
  await vm.runInContext('prepareWallpaper(snapshot)', context)
  expect(callService).toHaveBeenCalledTimes(1)
  expect(callService.mock.calls[0][0]).toBe('wallpaperCache')
  expect((context.snapshot as typeof original).baseConfig.wallpaper.src).toBe('blob:local-media')
  expect(vm.runInContext('restoreWallpaper(snapshot)', context)).toEqual(original)
})

it('首次无缓存及切换壁纸都会下载，重复捕获遮罩编辑不会重复下载', async () => {
  const callService = vi.fn().mockResolvedValue(null)
  const context = load(callService)
  context.snapshot = snapshot('https://www.bing.com/new.jpg', 'https://www.bing.com/new.jpg')
  await vm.runInContext('cacheWallpaper(snapshot)', context)
  await vm.runInContext('cacheWallpaper(snapshot)', context)
  expect(callService.mock.calls.map((args) => args[1].action)).toEqual(['read', 'save'])
  vm.runInContext("snapshot.baseConfig.wallpaper.src='https://www.bing.com/changed.jpg'", context)
  await vm.runInContext('cacheWallpaper(snapshot)', context)
  expect(callService.mock.calls.map((args) => args[1].action)).toEqual(['read', 'save', 'read', 'save'])
})
