import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { normalizeInitConfig, normalizeRuntimeConfig, persistInitConfig } from '../src/init-config'
import defaults from '../src/default-desktop.json'
import { configuredWallpaperUrl, startWallpaperAccessUpdates } from '../src/wallpaper-access'

const state = vi.hoisted(() => new Map<string, unknown>())
const watch = vi.hoisted(() => ({ notify: undefined as undefined | ((key: string) => void), stop: vi.fn() }))
vi.mock('../src/storage', () => ({
  readStore: async (key: string) => state.get(key),
  writeStore: async (key: string, value: unknown) => {
    state.set(key, value)
  },
  removeStore: async (key: string) => {
    state.delete(key)
  },
  watchStore: (notify: (key: string) => void) => {
    watch.notify = notify
    return watch.stop
  },
}))
const base = 'https://api.ycwlsoft.com/xtab/wallpapers/official/'
const id = 'a'.repeat(32)
const src = base + 'media/' + id
const thumb = base + 'cover/' + id
const suffix = () => '?e=' + (Math.floor(Date.now() / 1000) + 1200) + '&f=' + id + '&s=' + 'a'.repeat(43)
const response = (wallpaper: { src: string; thumb: string }) => ({
  version: '1',
  desktop: { ...defaults, baseConfig: { ...defaults.baseConfig, wallpaper: { ...defaults.baseConfig.wallpaper, ...wallpaper } } },
})
beforeEach(() => state.clear())
afterEach(() => vi.unstubAllGlobals())

it('config 只保留静态素材版本，不接收独立壁纸版本', () => {
  const mediaVersion = 'a'.repeat(64)
  expect(normalizeRuntimeConfig({ version: '1', mediaVersion, wallpaperVersion: 'b'.repeat(64) })).toEqual({ version: '1', mediaVersion })
})

it('网页和扩展共用本地变更通知；相同凭证、无关存储与销毁后不再通知', async () => {
  const window = new EventTarget(),
    changed = vi.fn()
  vi.stubGlobal('window', window)
  window.addEventListener('xtab:wallpaper-access-updated', changed)
  const stop = startWallpaperAccessUpdates()
  await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
  state.set('initConfig', response({ src: src + suffix(), thumb: thumb + suffix() }))
  watch.notify?.('initConfig')
  await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2))
  watch.notify?.('initConfig')
  watch.notify?.('desktop')
  for (let index = 0; index < 12; index++) await Promise.resolve()
  expect(changed).toHaveBeenCalledTimes(2)
  stop()
  state.clear()
  watch.notify?.('initConfig')
  for (let index = 0; index < 12; index++) await Promise.resolve()
  expect(changed).toHaveBeenCalledTimes(2)
  expect(watch.stop).toHaveBeenCalled()
})

it('统一 config 仅从 baseConfig.wallpaper 读取签名，不增加顶层副本', async () => {
  const wallpaperAccess = { src: src + suffix(), thumb: thumb + suffix() }
  const config = normalizeInitConfig({ ...response(wallpaperAccess), wallpaperAccess })
  expect(config).not.toHaveProperty('wallpaperAccess')
  expect(config.desktop.baseConfig.wallpaper).toMatchObject(wallpaperAccess)
  expect(normalizeRuntimeConfig({ version: '1', wallpaperAccess })).not.toHaveProperty('wallpaperAccess')
  await persistInitConfig(config)
  expect(await configuredWallpaperUrl(src + '?e=1&f=old&s=old')).toBe(wallpaperAccess.src)
  expect(await configuredWallpaperUrl(thumb)).toBe(wallpaperAccess.thumb)
  expect(await configuredWallpaperUrl(src.replace(id, 'b'.repeat(32)) + suffix())).toContain('b'.repeat(32))
  expect(await configuredWallpaperUrl('https://example.com/image.png')).toBe('https://example.com/image.png')
})

it('拒绝跨域、错配封面、缺失签名，过期或尚未下发凭证时不请求无效资源', async () => {
  for (const wallpaperAccess of [
    { src: src + suffix(), thumb: thumb.replace(id, 'b'.repeat(32)) + suffix() },
    { src: src.replace('api.ycwlsoft.com', 'evil.test') + suffix(), thumb: thumb + suffix() },
    { src, thumb },
  ]) {
    state.set('initConfig', response(wallpaperAccess))
    expect(await configuredWallpaperUrl(src)).toBe('')
  }
  state.set('initConfig', { wallpaperAccess: { src: src + suffix(), thumb: thumb + suffix() } })
  expect(await configuredWallpaperUrl(src)).toBe('')
  expect(await configuredWallpaperUrl(src + '?e=1&f=' + id + '&s=' + 'a'.repeat(43))).toBe('')
})

it('只替换签名参数，内容版本和其他查询身份不能串用', async () => {
  const valid = src + suffix()
  state.set('initConfig', response({ src: valid, thumb: thumb + suffix() }))
  const selected = src + suffix() + '&v=another'
  expect(await configuredWallpaperUrl(selected)).toBe(selected)
  expect(await configuredWallpaperUrl(src)).toBe(valid)
})
