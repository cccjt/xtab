import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  AGGREGATE_FRAME_NAME,
  aggregateSearchUrl,
  normalizeAggregateEngines,
  parseAggregateSearchParams,
} from '../native/aggregate-search.js'
import { scriptMessage } from '../native/script-model.js'
import {
  bindAggregateFrameLinks,
  buildAggregateFrameCss,
  isAggregateFrame,
  isGoogleResultLink,
} from '../src/search-enhance/embed'
import { searchEngineById } from '../src/search-enhance/engines'

describe('聚合搜索协议', () => {
  const engines = [
    { key: 'baidu', title: '百度', url: 'https://www.baidu.com/s?wd=%E6%B5%8B%E8%AF%95' },
    { key: 'bing', title: '必应', url: 'https://www.bing.com/search?q=%E6%B5%8B%E8%AF%95' },
  ]

  it('构建并解析聚合搜索地址，保留关键词与引擎顺序', () => {
    const url = aggregateSearchUrl('测试', engines)
    expect(url.startsWith('aggregate.html?')).toBe(true)
    const parsed = parseAggregateSearchParams(url.slice(url.indexOf('?')))
    expect(parsed).toEqual({ query: '测试', engines })
  })

  it('过滤非法地址与重复 key，最多保留 4 个引擎', () => {
    const list = normalizeAggregateEngines([
      { key: 'a', title: 'A', url: 'javascript:alert(1)' },
      { key: 'baidu', title: '百度', url: 'https://www.baidu.com/s?wd=' },
      { key: 'baidu', title: '重复', url: 'https://www.baidu.com/s?wd=2' },
      { key: 'b', title: 'B', url: 'https://www.bing.com/search?q=' },
      { key: 'c', title: 'C', url: 'https://www.google.com/search?q=' },
      { key: 'd', title: 'D', url: 'https://www.sogou.com/web?query=' },
      { key: 'e', title: 'E', url: 'https://www.so.com/s?q=' },
    ])
    expect(list.map((item) => item.key)).toEqual(['baidu', 'b', 'c', 'd'])
    expect(() => normalizeAggregateEngines([{ key: 'x', title: 'X', url: 'file:///a' }])).toThrow('搜索引擎')
    expect(() => aggregateSearchUrl('', engines)).toThrow('搜索内容')
    expect(() => parseAggregateSearchParams('?q=测试&engines=bad')).toThrow('搜索引擎参数无效')
    expect(() => parseAggregateSearchParams('?engines=[]')).toThrow('缺少搜索关键词')
  })

  it('聚合页只为当前标签页的 sub_frame 移除嵌入限制响应头', () => {
    const source = readFileSync('src/aggregate/main.ts', 'utf8')
    expect(source).toContain('updateSessionRules')
    expect(source).toContain("header: 'x-frame-options'")
    expect(source).toContain("header: 'content-security-policy'")
    expect(source).toContain('tabIds: [tabId]')
    expect(source).toContain("resourceTypes: ['sub_frame']")
    expect(source).toContain('aggregate-frame')
    expect(source).toContain('allow-same-origin allow-forms')
    expect(source).not.toContain('allow-top-navigation')
    const manifest = JSON.parse(readFileSync('public/manifest.json', 'utf8'))
    expect(manifest.permissions).toContain('declarativeNetRequest')
    expect(readFileSync('vite.config.ts', 'utf8')).toContain("aggregate: 'aggregate.html'")
    expect(readFileSync('tools/offline-package-guard.mjs', 'utf8')).toContain("'aggregate.html'")
    expect(readFileSync('native/script-widget.js', 'utf8')).toContain("type==='xtab-script:aggregate'")
    expect(readFileSync('src/plugin-page.ts', 'utf8')).toContain("type === 'xtab-script:aggregate'")
    expect(readFileSync('site/assets/js/widget-doc-data.js', 'utf8')).toContain('GM_openAggregateSearch(options)')
  })

  it('脚本消息白名单接受聚合搜索打开消息', () => {
    const source = { postMessage() {} } as unknown as Window
    const event = { source, origin: 'null', data: { type: 'xtab-script:aggregate', run: 'r' } } as unknown as MessageEvent
    expect(scriptMessage(event, source, 'r')).toBe(true)
    expect(scriptMessage(event, source, 'other')).toBe(false)
  })

  it('聚合列 iframe 注入全宽样式并去掉各引擎结果页左右边距', () => {
    const bing = buildAggregateFrameCss(searchEngineById('bing'))
    expect(bing).toContain('overflow-x:hidden!important')
    expect(bing).toContain('#b_results{display:block!important;width:100%!important')
    expect(bing).toContain('#b_context,#b_ads,#b_ads_commercial{display:none!important;}')
    expect(bing).toContain('#b_header{min-width:0!important;width:100%!important')
    const baidu = buildAggregateFrameCss(searchEngineById('baidu'))
    expect(baidu).toContain('#content_right{display:none!important;}')
    expect(baidu).toContain('#content_left,#container.sam_newgrid #content_left')
    expect(baidu).toContain('width:100%!important;max-width:100%!important;min-width:0!important')
    const google = buildAggregateFrameCss(searchEngineById('google'))
    // 谷歌结果页原本已按视口自适应，聚合列不再覆盖其宽度和边距，避免内容被裁切。
    expect(google).toBe('')
    for (const id of ['sogou', 'so360', 'duckduckgo', 'dogedoge'] as const) {
      expect(buildAggregateFrameCss(searchEngineById(id))).toContain('width:100%!important')
    }
    // 仅聚合页 iframe 且 name 匹配时启用，顶层结果页与其它页面嵌入不受影响。
    const frameWindow = { name: AGGREGATE_FRAME_NAME, self: {}, top: {} } as unknown as Window
    expect(isAggregateFrame(frameWindow)).toBe(true)
    const top = {}
    expect(isAggregateFrame({ name: AGGREGATE_FRAME_NAME, self: top, top } as unknown as Window)).toBe(false)
    expect(isAggregateFrame({ name: '', self: {}, top: {} } as unknown as Window)).toBe(false)
    const manifest = JSON.parse(readFileSync('public/manifest.json', 'utf8'))
    const entry = manifest.content_scripts.find((item: any) => (item.js || []).includes('content/search-enhance.js'))
    expect(entry.all_frames).toBe(true)
    expect(entry.run_at).toBe('document_start')
    const aggregateSource = readFileSync('src/aggregate/main.ts', 'utf8')
    expect(aggregateSource).toContain("frame.setAttribute('name', AGGREGATE_FRAME_NAME)")
    const contentSource = readFileSync('src/search-enhance/content.ts', 'utf8')
    expect(contentSource).toContain('isAggregateFrame(window)')
    expect(contentSource).toContain('startAggregateFrame(profile)')
    expect(contentSource).toContain('bindAggregateFrameLinks(profile)')
    expect(contentSource).toContain('normalizeSearchEnhance({ autoPage: true })')
    expect(contentSource).toContain('bindAutoPage(state)')
  })

  it('聚合列内谷歌结果链接点击后在新窗口打开，其它引擎保持原行为', () => {
    const anchor = (inResult: boolean, excluded = false) => {
      const link: any = {
        tagName: 'A',
        href: 'https://example.com/target',
        getAttribute: (name: string) => (name === 'href' ? 'https://example.com/target' : null),
        closest: (selector: string) => {
          if (selector === '#rso, #search') return inResult && !excluded ? {} : null
          if (selector.includes('#botstuff')) return excluded ? {} : null
          return null
        },
      }
      return link
    }
    expect(isGoogleResultLink(anchor(true))).toBe(true)
    expect(isGoogleResultLink(anchor(false))).toBe(false)
    expect(isGoogleResultLink(anchor(true, true))).toBe(false)
    const listeners: Record<string, Function> = {}
    const opened: unknown[][] = []
    const doc = {
      addEventListener: (type: string, fn: Function) => {
        listeners[type] = fn
      },
    }
    const win = { open: (...args: unknown[]) => opened.push(args) }
    bindAggregateFrameLinks(searchEngineById('google'), doc as any, win as any)
    const makeEvent = (link: any, extra: Record<string, unknown> = {}) => {
      const event = {
        target: { closest: (selector: string) => (selector === 'a[href]' ? link : null) },
        button: 0,
        defaultPrevented: false,
        prevented: false,
        stopped: false,
        preventDefault() {
          this.prevented = true
          this.defaultPrevented = true
        },
        stopPropagation() {
          this.stopped = true
        },
        stopImmediatePropagation() {},
        ...extra,
      }
      return event
    }
    const event = makeEvent(anchor(true))
    listeners.click(event)
    expect(event.prevented).toBe(true)
    expect(event.stopped).toBe(true)
    expect(opened).toEqual([['https://example.com/target', '_blank', 'noopener,noreferrer']])
    // 非结果区链接、带修饰键或非左键点击不拦截。
    listeners.click(makeEvent(anchor(false)))
    listeners.click(makeEvent(anchor(true), { ctrlKey: true }))
    listeners.click(makeEvent(anchor(true), { button: 1 }))
    expect(opened).toHaveLength(1)
    // 其它引擎不绑定新窗口打开逻辑。
    const otherListeners: Record<string, Function> = {}
    bindAggregateFrameLinks(
      searchEngineById('bing'),
      { addEventListener: (type: string, fn: Function) => (otherListeners[type] = fn) } as any,
      win as any,
    )
    expect(otherListeners.click).toBeUndefined()
  })
})
