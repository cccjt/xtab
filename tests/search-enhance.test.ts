import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_SEARCH_ENHANCE,
  extractSearchEnhance,
  hasActiveSearchEnhance,
  isValidSearchEnhanceConfig,
  normalizeBlockRules,
  normalizeSearchEnhance,
  searchInstanceIds,
} from '../src/search-enhance/settings'
import { findBlockedRule, matchBlockRule, parseBlockRule } from '../src/search-enhance/rules'
import {
  decodeBingResultUrl,
  decodeDuckDuckGoResultUrl,
  decodeGoogleResultUrl,
  decodeRedirectUrl,
  safeHttpUrl,
} from '../src/search-enhance/redirect'
import { detectSearchEngine } from '../src/search-enhance/engines'
import { resolveRedirectTarget, searchEnhanceService } from '../src/search-enhance/service'

function searchSnapshot(enhance: Record<string, unknown> | null, legacy?: Record<string, unknown>) {
  return {
    navConfig: [
      {
        id: 'home',
        children: [
          { id: 'native-search', component: 'xtabScript', config: { scriptUid: 'xtab-open-search' } },
          { id: 'other', component: 'xtabScript', config: { scriptUid: 'custom-search' } },
          {
            id: 'folder',
            type: 'folder',
            children: [
              {
                id: 'search-2',
                component: 'xtabScript',
                config: {
                  scriptUid: 'xtab-open-search',
                  scriptStorage: legacy ? { engines: { enhance: legacy } } : undefined,
                },
              },
            ],
          },
        ],
      },
    ],
    componentConfig: { instances: enhance ? { 'native-search': { engines: { enhance } } } : {} },
  }
}

describe('搜索结果增强设置', () => {
  it('默认全部增强关闭并保留隐藏被屏蔽结果，默认归一化结果与严格校验一致', () => {
    expect(DEFAULT_SEARCH_ENHANCE).toMatchObject({
      updatedAt: 0,
      redirect: false,
      removeAds: false,
      favicon: false,
      columns: 1,
      contentMinWidth: 960,
      contentMaxWidth: 1600,
      autoPage: false,
      counter: false,
      darkMode: false,
      noUnderline: false,
      blockEnabled: false,
      blockHide: true,
      blockRules: [],
      customCss: '',
    })
    const normalized = normalizeSearchEnhance(null)
    expect(normalized).toEqual(DEFAULT_SEARCH_ENHANCE)
    expect(isValidSearchEnhanceConfig(normalized)).toBe(true)
    expect(hasActiveSearchEnhance(normalized)).toBe(false)
    expect(hasActiveSearchEnhance({ ...normalized, redirect: true })).toBe(true)
    expect(hasActiveSearchEnhance({ ...normalized, blockHide: false })).toBe(false)
    expect(hasActiveSearchEnhance({ ...normalized, customCss: 'a{}' })).toBe(true)
  })

  it('归一化忽略非法字段、裁剪规则并保留有限数量', () => {
    const normalized = normalizeSearchEnhance({
      updatedAt: 120,
      redirect: true,
      favicon: 'yes',
      columns: 3,
      blockRules: [' zhihu.com ', 'ZHIHU.COM', '', '# 注释', 'mp.weixin.qq.com/s', 3, 'x'.repeat(250)],
      customCss: 'a{}'.repeat(8000),
    })
    expect(normalized.redirect).toBe(true)
    expect(normalized.favicon).toBe(false)
    expect(normalized.columns).toBe(3)
    expect(normalized.updatedAt).toBe(120)
    expect(normalized.blockRules.slice(0, 4)).toEqual(['zhihu.com', '# 注释', 'mp.weixin.qq.com/s', 'x'.repeat(200)])
    expect(normalized.blockRules).toHaveLength(4)
    expect(normalized.customCss.length).toBe(20000)
    expect(normalizeBlockRules(Array.from({ length: 260 }, (_, index) => 'site' + index + '.com'))).toHaveLength(200)
    expect(isValidSearchEnhanceConfig({ updatedAt: 1, blockRules: ['zhihu.com', 'ZHIHU.COM'] })).toBe(false)
    expect(isValidSearchEnhanceConfig({ blockRules: ['x'.repeat(201)] })).toBe(false)
    expect(isValidSearchEnhanceConfig({ customCss: 'a'.repeat(20001) })).toBe(false)
    expect(isValidSearchEnhanceConfig({ redirect: 'true' })).toBe(false)
    expect(isValidSearchEnhanceConfig({ updatedAt: -1 })).toBe(false)
    expect(isValidSearchEnhanceConfig({ unknown: true })).toBe(false)
    expect(isValidSearchEnhanceConfig({ columns: 5 })).toBe(false)
    expect(isValidSearchEnhanceConfig({ columns: '2' })).toBe(false)
    expect(isValidSearchEnhanceConfig({ columns: 4 })).toBe(true)
    expect(isValidSearchEnhanceConfig({ contentMinWidth: 960, contentMaxWidth: 1600 })).toBe(true)
    expect(isValidSearchEnhanceConfig({ contentMinWidth: 319 })).toBe(false)
    expect(isValidSearchEnhanceConfig({ contentMaxWidth: 2401 })).toBe(false)
    expect(isValidSearchEnhanceConfig({ contentMinWidth: 1200, contentMaxWidth: 1000 })).toBe(false)
    expect(isValidSearchEnhanceConfig([])).toBe(false)
    // 旧版布尔开关映射为列数，新写入只接受 columns。
    expect(normalizeSearchEnhance({ twoColumn: true }).columns).toBe(2)
    expect(normalizeSearchEnhance({ columns: 4 }).columns).toBe(4)
    expect(normalizeSearchEnhance({ contentMinWidth: 200, contentMaxWidth: 500 }).contentMinWidth).toBe(320)
    expect(normalizeSearchEnhance({ contentMinWidth: 1800, contentMaxWidth: 1000 })).toMatchObject({
      contentMinWidth: 1800,
      contentMaxWidth: 1800,
    })
    expect(hasActiveSearchEnhance({ ...normalized, columns: 2 })).toBe(true)
  })

  it('从搜索框实例读取最新一份增强配置，兼容旧 scriptStorage 且忽略其它脚本', () => {
    const snapshot: any = searchSnapshot({ updatedAt: 100, redirect: true, blockRules: ['zhihu.com'] }, { updatedAt: 50, favicon: true })
    // 另一分组/文件夹里的搜索实例保存了更新配置，应优先采用。
    snapshot.componentConfig.instances = {
      'native-search': { engines: { enhance: { updatedAt: 100, redirect: true, blockRules: ['zhihu.com'] } } },
      'search-2': { engines: { enhance: { updatedAt: 300, favicon: true, blockRules: ['a.com', 'A.COM', ''] } } },
    }
    const extracted = extractSearchEnhance(snapshot)
    expect(extracted).toMatchObject({ updatedAt: 300, redirect: false, favicon: true, blockRules: ['a.com'], blockHide: true })
    const legacyOnly = extractSearchEnhance(
      searchSnapshot(null, { updatedAt: 40, counter: true, blockRules: ['# 注释', 'tieba.baidu.com'] }),
    )
    expect(legacyOnly).toMatchObject({
      updatedAt: 40,
      counter: true,
      blockRules: ['# 注释', 'tieba.baidu.com'],
    })
    expect(extractSearchEnhance({ navConfig: [] })).toEqual(DEFAULT_SEARCH_ENHANCE)
    expect(extractSearchEnhance(searchSnapshot({ updatedAt: 5, darkMode: true }))).toMatchObject({ darkMode: true })
  })

  it('内置原生搜索框的本地存储设置参与比较，且按实例标识读取', () => {
    const snapshot = searchSnapshot({ updatedAt: 100, redirect: true })
    const localStores = {
      'native-search': {
        engines: { enhance: { updatedAt: 500, autoPage: true, blockRules: ['# 注释', 'tieba.baidu.com'] } },
        history: ['旧记录'],
      },
    }
    expect(extractSearchEnhance(snapshot, localStores)).toMatchObject({
      updatedAt: 500,
      autoPage: true,
      redirect: false,
      blockRules: ['# 注释', 'tieba.baidu.com'],
    })
    expect(extractSearchEnhance(snapshot, { other: localStores['native-search'] })).toMatchObject({ updatedAt: 100, redirect: true })
    expect(searchInstanceIds(snapshot)).toEqual(['native-search', 'search-2'])
    expect(
      searchInstanceIds({ navConfig: [{ children: [{ id: 'x', component: 'xtabScript', config: { scriptUid: 'other' } }] }] }),
    ).toEqual([])
  })
})

describe('网站屏蔽规则', () => {
  it('支持域名、子域名、通配与路径前缀，不误伤相似域名', () => {
    expect(matchBlockRule('zhihu.com', 'https://www.zhihu.com/question/1')).toBe(true)
    expect(matchBlockRule('zhihu.com', 'https://zhihu.com/')).toBe(true)
    expect(matchBlockRule('zhihu.com', 'https://evilzhihu.com/')).toBe(false)
    expect(matchBlockRule('*.example.com', 'https://a.example.com/x')).toBe(true)
    expect(matchBlockRule('*.example.com', 'https://example.com/x')).toBe(true)
    expect(matchBlockRule('*.google.*', 'https://www.google.co.jp/search?q=1')).toBe(true)
    expect(matchBlockRule('mp.weixin.qq.com/s', 'https://mp.weixin.qq.com/s/abc')).toBe(true)
    expect(matchBlockRule('mp.weixin.qq.com/s', 'https://mp.weixin.qq.com/other')).toBe(false)
    expect(matchBlockRule('https://tieba.baidu.com/f?kw=abc', 'https://tieba.baidu.com/f?kw=abc&pn=10')).toBe(true)
    expect(matchBlockRule('# zhihu.com', 'https://www.zhihu.com/')).toBe(false)
    expect(parseBlockRule('! tieba.baidu.com')).toBeNull()
    expect(findBlockedRule('https://www.zhihu.com/question/1', ['example.com', 'zhihu.com'])).toBe('zhihu.com')
    expect(findBlockedRule('https://example.org/', ['example.com'])).toBeNull()
  })
})

describe('跳转链接解析', () => {
  it('本地还原必应、谷歌与 DuckDuckGo 目标地址并拒绝非 HTTP 协议', () => {
    const target = 'https://example.com/path?a=1&b=2'
    const bing = 'https://www.bing.com/ck/a?!&&p=abc&u=a1' + Buffer.from(target).toString('base64url') + '&ntb=1'
    expect(decodeBingResultUrl(bing)).toBe(target)
    expect(decodeBingResultUrl('https://www.bing.com/search?q=example.com')).toBeNull()
    const google = 'https://www.google.com/url?q=' + encodeURIComponent(target) + '&sa=U'
    expect(decodeGoogleResultUrl(google)).toBe(target)
    expect(decodeGoogleResultUrl('https://www.google.com/url?url=https://example.org/x')).toBe('https://example.org/x')
    expect(decodeGoogleResultUrl('https://www.google.com/search?q=x')).toBeNull()
    const ddg = 'https://duckduckgo.com/l/?uddg=' + encodeURIComponent(target) + '&rut=ab'
    expect(decodeDuckDuckGoResultUrl(ddg)).toBe(target)
    expect(decodeDuckDuckGoResultUrl('https://html.duckduckgo.com/html/?q=x')).toBeNull()
    expect(decodeRedirectUrl(bing)).toBe(target)
    expect(decodeRedirectUrl('https://www.baidu.com/link?url=abc')).toBeNull()
    const jsTarget = 'https://www.bing.com/ck/a?u=a1' + Buffer.from('javascript:alert(1)').toString('base64url')
    expect(decodeBingResultUrl(jsTarget)).toBeNull()
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull()
    expect(safeHttpUrl('http://user:pass@example.com/')).toBeNull()
  })
})

describe('搜索引擎识别', () => {
  it('按主机与路径区分结果页，非搜索页不启用', () => {
    expect(detectSearchEngine('https://www.baidu.com/s?wd=x')?.id).toBe('baidu')
    expect(detectSearchEngine('https://www.baidu.com/')?.id).toBeUndefined()
    expect(detectSearchEngine('https://www.bing.com/search?q=x')?.id).toBe('bing')
    expect(detectSearchEngine('https://cn.bing.com/search?q=x')?.id).toBe('bing')
    expect(detectSearchEngine('https://www.google.com/search?q=x')?.id).toBe('google')
    expect(detectSearchEngine('https://www.google.com.hk/search?q=x')?.id).toBe('google')
    expect(detectSearchEngine('https://www.google.com/maps')?.id).toBeUndefined()
    expect(detectSearchEngine('https://www.sogou.com/web?query=x')?.id).toBe('sogou')
    expect(detectSearchEngine('https://www.so.com/s?q=x')?.id).toBe('so360')
    expect(detectSearchEngine('https://www.haosou.com/s?q=x')?.id).toBe('so360')
    expect(detectSearchEngine('https://duckduckgo.com/?q=x')?.id).toBe('duckduckgo')
    expect(detectSearchEngine('https://html.duckduckgo.com/html/?q=x')?.id).toBe('duckduckgo')
    expect(detectSearchEngine('https://www.dogedoge.com/results?q=x')?.id).toBe('dogedoge')
    expect(detectSearchEngine('https://example.com/search?q=x')).toBeNull()
    expect(detectSearchEngine('not a url')).toBeNull()
  })

  it('每个引擎配置都声明结果范围、标题链接与跳转策略', () => {
    const engines = [
      'https://www.baidu.com/s?wd=x',
      'https://www.bing.com/search?q=x',
      'https://www.google.com/search?q=x',
      'https://www.sogou.com/web?query=x',
      'https://www.so.com/s?q=x',
      'https://duckduckgo.com/?q=x',
      'https://www.dogedoge.com/results?q=x',
    ].map((url) => detectSearchEngine(url)!)
    for (const engine of engines) {
      expect(engine.scopes.length).toBeGreaterThan(0)
      expect(engine.titleLink.length).toBeGreaterThan(0)
      expect(['local', 'remote', 'both']).toContain(engine.redirect)
    }
  })
})

describe('宿主跳转解析服务', () => {
  it('跟随重定向并取最终地址，取消正文下载后返回', async () => {
    const cancel = vi.fn(async () => {})
    const stub = vi.fn(async (_url: string, _init?: RequestInit) => ({ url: 'https://example.com/final', body: { cancel } }))
    const target = await resolveRedirectTarget('https://www.baidu.com/link?url=abc', stub as unknown as typeof fetch)
    expect(target).toBe('https://example.com/final')
    expect(stub).toHaveBeenCalledWith(
      'https://www.baidu.com/link?url=abc',
      expect.objectContaining({ method: 'GET', redirect: 'follow', credentials: 'include' }),
    )
    expect(cancel).toHaveBeenCalledTimes(1)
    await expect(resolveRedirectTarget('javascript:alert(1)', stub as unknown as typeof fetch)).rejects.toThrow('跳转地址无效')
    await expect(resolveRedirectTarget('https://example.com/link?to=x', stub as unknown as typeof fetch)).rejects.toThrow('跳转地址无效')
  })

  it('settings 返回最新增强配置，未知操作显式报错', async () => {
    const loader = vi.fn(async () => ({
      snapshot: searchSnapshot({ updatedAt: 9, redirect: true, blockRules: ['zhihu.com'] }),
      localStores: { 'native-search': { engines: { enhance: { updatedAt: 10, favicon: true } } } },
    }))
    await expect(searchEnhanceService({ type: 'searchEnhance', action: 'settings' }, loader)).resolves.toMatchObject({
      updatedAt: 10,
      redirect: false,
      favicon: true,
    })
    await expect(searchEnhanceService({ type: 'searchEnhance', action: 'other' }, loader)).rejects.toThrow('不支持的搜索增强操作')
  })
})
