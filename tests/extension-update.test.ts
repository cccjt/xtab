import { referencePath } from '../tools/reference-path.mjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'

/** 官网更新检查返回结构，供动态导入的 JS 模块使用 */
interface ExtensionUpdateResult {
  current: string
  version: string
  updateAvailable: boolean
  page: string
  failed: boolean
}

const modulePath = '../native/extension-update.js'
const PRODUCT_PAGE = 'https://www.ycwlsoft.com/products/xtab'

/** 模拟扩展/网页版读取到的当前版本 */
function stubVersion(version = '1.1.16') {
  vi.stubGlobal('chrome', { runtime: { getManifest: () => ({ version }) } })
}

/** 每次重新加载模块，避免模块级缓存影响用例 */
async function loadChecker() {
  vi.resetModules()
  const module = (await import(modulePath)) as { checkExtensionUpdate: () => Promise<ExtensionUpdateResult> }
  return module.checkExtensionUpdate
}

beforeEach(() => {
  stubVersion()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('官网更新检查', () => {
  it('发现更高版本时返回可更新，并缓存成功结果', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ version: '1.1.17' }) })
    vi.stubGlobal('fetch', fetchMock)
    const check = await loadChecker()

    await expect(check()).resolves.toMatchObject({
      current: '1.1.16',
      version: '1.1.17',
      updateAvailable: true,
      page: PRODUCT_PAGE,
      failed: false,
    })
    // 第二次调用命中 6 小时缓存，不再发请求
    await expect(check()).resolves.toMatchObject({ updateAvailable: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('按数值比较版本号，1.1.9 能正确识别 1.1.16 为新版', async () => {
    stubVersion('1.1.9')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ version: '1.1.16' }) }))
    const check = await loadChecker()
    await expect(check()).resolves.toMatchObject({ current: '1.1.9', version: '1.1.16', updateAvailable: true })
  })

  it('当前已是最新或更高版本时不提示更新', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ version: '1.1.16' }) }))
    const check = await loadChecker()
    await expect(check()).resolves.toMatchObject({ updateAvailable: false, failed: false })

    vi.resetModules()
    stubVersion('1.1.17')
    const older = (await import(modulePath)) as { checkExtensionUpdate: () => Promise<ExtensionUpdateResult> }
    await expect(older.checkExtensionUpdate()).resolves.toMatchObject({ version: '1.1.16', updateAvailable: false })
  })

  it('网络失败返回失败态且不缓存，下次打开设置页会重试', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ version: '1.1.17' }) })
    vi.stubGlobal('fetch', fetchMock)
    const check = await loadChecker()

    await expect(check()).resolves.toMatchObject({ updateAvailable: false, failed: true })
    await expect(check()).resolves.toMatchObject({ updateAvailable: true, failed: false })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('接口返回非三段式版本时按失败处理，避免误报可更新', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ version: 'latest' }) }))
    const check = await loadChecker()
    await expect(check()).resolves.toMatchObject({ updateAvailable: false, failed: true })
  })
})

describe('更新入口接线', () => {
  it('版本接口接入官网检查，侧栏只在 updateAvailable 时显示 New 徽标', () => {
    const api = fs.readFileSync(referencePath('public/xtab/chunks/xtab-eSYlkI7P.js'), 'utf8')
    expect(api).toContain('checkExtensionUpdate')
    expect(api).toContain("e?.type==='update'")

    const sidebar = fs
      .readdirSync(referencePath('public/xtab/chunks'))
      .filter((name) => /^index-.*\.js$/.test(name))
      .map((name) => fs.readFileSync(referencePath('public/xtab/chunks/') + name, 'utf8'))
      .find((text) => text.includes('isNewVersion'))
    expect(sidebar).toBeTruthy()
    expect(sidebar).toContain('a.isNewVersion=!!(t.data&&t.data.updateAvailable)')
    expect(sidebar).toContain('href:"https://www.ycwlsoft.com/products/xtab"')
  })

  it('关于页官网链接指向产品页，并展示更新入口', () => {
    const about = fs.readFileSync(referencePath('public/xtab/chunks/about-BKchE2hv.js'), 'utf8')
    expect(about).toContain('https://www.ycwlsoft.com/products/xtab')
    expect(about).toContain('发现新版本')
    expect(about).toContain('前往官网更新')
  })
})
