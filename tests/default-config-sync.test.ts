import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import bootstrap from '../src/bootstrap-defaults.json'
// @ts-expect-error 构建工具使用 JavaScript，未提供类型声明。
import { syncDefaultDesktop, checkDefaultDesktop, checkCloudDesktop } from '../tools/default-config-sync.mjs'

const directories: string[] = []

it('默认源拒绝临时壁纸签名，凭证只随 config 运行资料下发', async () => {
  const options = await files()
  const value = desktop()
  value.baseConfig.wallpaper.src =
    'https://api.ycwlsoft.com/xtab/wallpapers/official/media/' + 'a'.repeat(32) + '?e=9999999999&f=fp&s=signature'
  await writeFile(options.source, JSON.stringify(value))
  await expect(syncDefaultDesktop(options)).rejects.toThrow('签名')
})

it('构建使用真实桌面校验；发布通过线上检查后不再次生成另一份数据', async () => {
  const { scripts } = JSON.parse(await readFile('package.json', 'utf8'))
  expect(scripts['defaults:validate']).toContain('tests/bundled-default-desktop.test.ts')
  expect(scripts.build.split(' && ')).toEqual(['pnpm defaults:sync', 'pnpm defaults:validate', 'pnpm build:prepared'])
  expect(scripts.release.split(' && ')).toEqual([
    'pnpm defaults:sync',
    'pnpm defaults:validate',
    'pnpm defaults:check-cloud',
    'pnpm build:prepared',
  ])
  expect(scripts['build:prepared']).not.toContain('defaults:sync')
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

/** 最小完整协议夹具，避免测试依赖线上与相邻后端仓库。 */
function desktop() {
  const value: any = structuredClone(bootstrap)
  value.componentConfig = {
    clock: value.baseConfig.time,
    search: { ...value.baseConfig.search, searchEngine: value.baseConfig.searchEngine, useSearch: value.baseConfig.useSearch },
    hotSearch: { subscriptions: ['board'], active: 'board', layout: 'list', cacheTtlMs: 14400000 },
    weather: { autoLocate: true, autoLocateChosen: false, location: {}, manualLocation: {}, recentCities: [], cacheTtlMs: 7200000 },
    calendar: { weekBegin1: true },
    bilibili: { playbackMode: 'popup', playbackLayout: 'douyin', cardWidth: 360 },
    movie: {
      version: 1,
      sites: [{ id: 'test', name: '测试', base: 'https://example.com' }],
      siteId: 'test',
      preferences: { fullscreen: false, width: '90%', height: '88%', theme: 'dark' },
    },
    translate: { from: 'auto', to: 'zh', appid: '', secret: '' },
    notes: { sourceMode: false },
    instances: {},
  }
  for (const key of ['time', 'search', 'searchEngine', 'useSearch', 'hotSearch']) delete value.baseConfig[key]
  delete value.notes
  return value
}

it('默认天气配置必须归入组件配置，不能混入实时响应或历史存储', async () => {
  const options = await files()
  await syncDefaultDesktop(options)
  const before = await readFile(options.target, 'utf8')
  for (const mutate of [
    (value: any) => delete value.componentConfig.weather,
    (value: any) => (value.storage.weather = { autoLocate: true }),
    (value: any) => (value.componentConfig.weather.now = { tmp: 20 }),
    (value: any) => (value.componentConfig.weather.location.now = { tmp: 20 }),
    (value: any) => (value.componentConfig.weather.manualLocation.daily_forecast = []),
    (value: any) => (value.componentConfig.weather.recentCities = [{ location: {}, now: { tmp: 20 } }]),
  ]) {
    const value = desktop()
    mutate(value)
    await writeFile(options.source, JSON.stringify(value))
    await expect(syncDefaultDesktop(options)).rejects.toThrow('天气')
    expect(await readFile(options.target, 'utf8')).toBe(before)
  }
})

it('默认源拒绝新闻数据、缺失偏好和用户实例，失败时保留已有副本', async () => {
  const options = await files()
  await syncDefaultDesktop(options)
  const before = await readFile(options.target, 'utf8')
  for (const mutate of [
    (value: any) => (value.notes = []),
    (value: any) => (value.storage.notesEnableV2 = true),
    (value: any) => (value.storage.showAddIconFlag = true),
    (value: any) => (value.storage.isNotesInited = true),
    (value: any) => (value.componentConfig.hotSearch.items = [{ title: '新闻数据' }]),
    (value: any) => delete value.componentConfig.hotSearch.cacheTtlMs,
    (value: any) => delete value.componentConfig.calendar.weekBegin1,
    (value: any) => (value.componentConfig.notes = {}),
    (value: any) => (value.componentConfig.instances = { user: { secret: 'private' } }),
  ]) {
    const value = desktop()
    mutate(value)
    await writeFile(options.source, JSON.stringify(value))
    await expect(syncDefaultDesktop(options)).rejects.toThrow()
    expect(await readFile(options.target, 'utf8')).toBe(before)
  }
})

/** 临时文件只落在系统临时目录，每项测试后清理。 */
async function files() {
  const directory = await mkdtemp(path.join(tmpdir(), 'xtab-defaults-'))
  directories.push(directory)
  const source = path.join(directory, 'server.json'),
    target = path.join(directory, 'bundled.json')
  await writeFile(source, JSON.stringify(desktop()))
  return { source, target }
}

it('从后端生成完整副本，校验不受对象键顺序影响', async () => {
  const options = await files()
  await syncDefaultDesktop(options)
  expect(JSON.parse(await readFile(options.target, 'utf8'))).toEqual(desktop())
  await writeFile(options.target, JSON.stringify(Object.fromEntries(Object.entries(desktop()).reverse())))
  await expect(checkDefaultDesktop(options)).resolves.toMatch(/^[a-f0-9]{64}$/)
})

it('字段、数组顺序漂移及缺失文件不能通过检查', async () => {
  const options = await files()
  await expect(checkDefaultDesktop(options)).rejects.toThrow()
  await syncDefaultDesktop(options)
  const changed = desktop()
  changed.componentConfig.search.searchEngine.reverse()
  await writeFile(options.target, JSON.stringify(changed))
  await expect(checkDefaultDesktop(options)).rejects.toThrow('不一致')
})

it('拒绝旧热榜字段和损坏 JSON，不能覆盖已有副本', async () => {
  const options = await files()
  await syncDefaultDesktop(options)
  const before = await readFile(options.target, 'utf8'),
    changed = desktop()
  changed.componentConfig.topSearch = changed.componentConfig.hotSearch
  delete changed.componentConfig.hotSearch
  await writeFile(options.source, JSON.stringify(changed))
  await expect(syncDefaultDesktop(options)).rejects.toThrow('hotSearch')
  await writeFile(options.source, '{')
  await expect(syncDefaultDesktop(options)).rejects.toThrow()
  expect(await readFile(options.target, 'utf8')).toBe(before)
})

it('只比较 config.desktop，不把登录状态和动态清单写入内置数据', async () => {
  const options = await files()
  await syncDefaultDesktop(options)
  const fetcher = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        code: 200,
        data: {
          desktop: desktop(),
          auth: { status: 'guest' },
          clientVersion: '9.9.9',
          components: [],
        },
      }),
    ),
  )
  await expect(checkCloudDesktop({ ...options, fetcher, version: '1.2.3' })).resolves.toMatch(/^[a-f0-9]{64}$/)
  expect(fetcher.mock.calls[0][1]).toMatchObject({ redirect: 'error', headers: { 'X-XTab-Version': '1.2.3' } })
  expect(fetcher.mock.calls[0][1].headers).not.toHaveProperty('Authorization')
})

it.each([
  [500, { code: 200, data: { desktop: desktop() } }],
  [200, { code: 503, data: { desktop: desktop() } }],
  [200, { code: 200, data: {} }],
])('HTTP %s 或业务/数据错误必须阻止发布', async (status, body) => {
  const options = await files()
  await syncDefaultDesktop(options)
  await expect(checkCloudDesktop({ ...options, fetcher: async () => new Response(JSON.stringify(body), { status }) })).rejects.toThrow()
})

it('稳定默认身份必须随 config 附带同资源有效签名才允许发布', async () => {
  const options = await files(),
    value = desktop()
  const base = 'https://api.ycwlsoft.com/xtab/wallpapers/official/'
  value.baseConfig.wallpaper.src = base + 'media/' + 'a'.repeat(32)
  value.baseConfig.wallpaper.thumb = base + 'cover/' + 'a'.repeat(32)
  await writeFile(options.source, JSON.stringify(value))
  await syncDefaultDesktop(options)
  const check = (wallpaper = value.baseConfig.wallpaper, extra = {}) =>
    checkCloudDesktop({
      ...options,
      fetcher: async () =>
        new Response(
          JSON.stringify({
            code: 200,
            data: {
              desktop: { ...value, baseConfig: { ...value.baseConfig, wallpaper: { ...value.baseConfig.wallpaper, ...wallpaper } } },
              ...extra,
            },
          }),
        ),
    })
  await expect(check()).rejects.toThrow('签名')
  const suffix = '?e=' + (Math.floor(Date.now() / 1000) + 1200) + '&f=' + 'a'.repeat(32) + '&s=' + 'b'.repeat(43)
  const valid = { src: value.baseConfig.wallpaper.src + suffix, thumb: value.baseConfig.wallpaper.thumb + suffix }
  await expect(check(valid)).resolves.toMatch(/^[a-f0-9]{64}$/)
  await expect(check({ ...valid, src: valid.src.replace(/e=\d+/, 'e=1') })).rejects.toThrow('签名')
  await expect(check({ ...valid, src: valid.src.replace('media/' + 'a'.repeat(32), 'media/' + 'b'.repeat(32)) })).rejects.toThrow('不一致')
  await expect(check({ ...valid, src: valid.src + '&v=changed' })).rejects.toThrow('不一致')
  await expect(check(valid, { wallpaperAccess: valid })).rejects.toThrow('wallpaperAccess')
})

it('云端有差异或网络失败时不修改内置副本', async () => {
  const options = await files()
  await syncDefaultDesktop(options)
  const before = await readFile(options.target, 'utf8'),
    value = desktop()
  value.navConfig[0].name = '不同的默认分组'
  await expect(
    checkCloudDesktop({ ...options, fetcher: async () => new Response(JSON.stringify({ code: 200, data: { desktop: value } })) }),
  ).rejects.toThrow('不一致')
  await expect(
    checkCloudDesktop({
      ...options,
      fetcher: async () => {
        throw Error('网络失败')
      },
    }),
  ).rejects.toThrow('网络失败')
  expect(await readFile(options.target, 'utf8')).toBe(before)
})
