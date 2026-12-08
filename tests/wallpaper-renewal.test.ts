import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { expect, it, vi } from 'vitest'

// 直接执行交付用的桥接源码，确保续期与比较规则和浏览器实际运行一致。
const bridge = readFileSync('native/bridge.js', 'utf8')
const code = bridge.slice(bridge.indexOf('const officialMedia='), bridge.indexOf('// 获取完整便签'))
const id = '0123456789abcdef0123456789abcdef'
const url = (kind: string, query: string) => `https://api.ycwlsoft.com/app/xtab/wallpapers/official/${kind}/${id}${query}`

function load(callService: ReturnType<typeof vi.fn>) {
  const context = vm.createContext({ callService })
  vm.runInContext(code, context)
  return context
}

/** 构造一份带官方壁纸的桌面快照。 */
function snapshot(src: string, thumb: string) {
  return { schemaVersion: 2, baseConfig: { wallpaper: { type: '2', name: '官方壁纸', src, thumb } }, navConfig: [], storage: {}, notes: [] }
}

it('官方壁纸签名过期时按 ID 续期，视频与封面都换成新地址', async () => {
  const callService = vi.fn(async () => ({ url: url('media', '?e=999&f=fp&s=new'), thumb: url('cover', '?e=999&f=fp&s=new') }))
  const context = load(callService)
  context.snapshot = snapshot(url('media', '?e=1&f=fp&s=old'), url('cover', '?e=1&f=fp&s=old'))
  await vm.runInContext('renewWallpaper(snapshot)', context)
  expect(callService).toHaveBeenCalledWith('wallpaper', { action: 'officialResolve', id }, 3000)
  const wallpaper = (context.snapshot as { baseConfig: { wallpaper: { src: string; thumb: string } } }).baseConfig.wallpaper
  expect(wallpaper.src).toBe(url('media', '?e=999&f=fp&s=new'))
  expect(wallpaper.thumb).toBe(url('cover', '?e=999&f=fp&s=new'))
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

it('续期失败保留原地址，不抛错阻塞桌面', async () => {
  const callService = vi.fn(async () => {
    throw Error('离线')
  })
  const context = load(callService)
  const src = url('media', '?e=1&f=fp&s=old')
  context.snapshot = snapshot(src, '')
  await expect(vm.runInContext('renewWallpaper(snapshot)', context)).resolves.toBeUndefined()
  expect((context.snapshot as { baseConfig: { wallpaper: { src: string } } }).baseConfig.wallpaper.src).toBe(src)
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
