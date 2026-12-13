import { describe, it, expect, vi } from 'vitest'
import { CLIENT_HEADER, VERSION_HEADER, detectClientChannel, clientChannel, clientVersion } from '../src/client-channel'

describe('客户端渠道标识', () => {
  it('请求头名称固定，网页版不带浏览器后缀', () => {
    expect(CLIENT_HEADER).toBe('X-XTab-Client')
    expect(detectClientChannel({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36', extension: false })).toBe('web')
    expect(detectClientChannel({ userAgent: '', extension: false })).toBe('web')
  })
  it('扩展版按浏览器 UA 识别', () => {
    const cases: [string, string, string][] = [
      ['Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36', 'chrome', 'ext-chrome'],
      ['Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', 'edge', 'ext-edge'],
      ['Mozilla/5.0 Firefox/134.0', 'firefox', 'ext-firefox'],
      ['Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36 OPR/117.0.0.0', 'opera', 'ext-opera'],
      ['Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36 Vivaldi/7.0', 'vivaldi', 'ext-vivaldi'],
      ['Mozilla/5.0 Chrome/131.0.0.0 YaBrowser/24.12', 'yandex', 'ext-yandex'],
      ['Mozilla/5.0 Chrome/108.0.0.0 Safari/537.36 QIHU 360SE', '360', 'ext-360'],
      ['Mozilla/5.0 Chrome/94.0.4606.71 Safari/537.36 QQBrowser/10.8', 'qq', 'ext-qq'],
      ['Mozilla/5.0 Chrome/94.0.4606.71 Safari/537.36 MetaSr', 'sogou', 'ext-sogou'],
    ]
    for (const [userAgent, , expected] of cases) expect(detectClientChannel({ userAgent, extension: true })).toBe(expected)
  })
  it('Brave 依赖运行环境标记，未知扩展归入 other', () => {
    expect(detectClientChannel({ userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36', extension: true, brave: true })).toBe('ext-brave')
    expect(detectClientChannel({ userAgent: '', extension: true })).toBe('ext-other')
  })
  it('运行环境没有扩展运行时即视为网页版', () => {
    expect(['web', 'ext-other']).toContain(clientChannel())
  })
  it('xTab 接口版本头名称固定，扩展优先读取实际清单版本', () => {
    expect(VERSION_HEADER).toBe('X-XTab-Version')
    expect(clientVersion()).toMatch(/^\d+\.\d+\.\d+$/)
    vi.stubGlobal('chrome', { runtime: { getManifest: () => ({ version: '0.1.2' }) } })
    try {
      expect(clientVersion()).toBe('0.1.2')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
