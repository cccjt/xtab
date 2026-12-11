import { expect, it, vi } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

/** 网络与图片解码为外部边界，实际执行候选发现、重试和取消逻辑。 */
function loader(service: Function, links: Record<string, string>[] = [], base = '', onParse = (_html: string) => {}) {
  const scope = vm.createContext({
    window: { __XTAB_SERVICE: service },
    URL,
    crypto,
    Blob,
    TextDecoder,
    Uint8Array,
    decodeIcon: async (blob: Blob) => 'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64'),
    document: {
      createElement(tag: string) {
        expect(tag).toBe('template')
        return {
          set innerHTML(html: string) {
            onParse(html)
          },
          content: {
            querySelector: (selector: string) =>
              selector === 'title'
                ? { textContent: '网易' }
                : selector === 'xtab-icon-base[href]' && base
                  ? { getAttribute: () => base }
                  : null,
            querySelectorAll: () => links.map((link) => ({ getAttribute: (name: string) => link[name] ?? null })),
          },
        }
      },
    },
  })
  const model = fs.readFileSync('native/script-model.js', 'utf8').replaceAll('export ', '')
  const image = fs
    .readFileSync('native/url-icon-image.js', 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replaceAll('export ', '')
  vm.runInContext(model + '\n' + image + '\nprepareIconImage=decodeIcon;', scope)
  return (signal = new AbortController().signal) => scope.fetchWebsiteIcon('https://163.com', signal)
}

it('根域名请求失败后仍能获取 www 站点的 HTTPS 图标', async () => {
  const service = vi.fn(async (_name, params) => {
    if (params.url === 'https://www.163.com/favicon.ico')
      return { ok: true, url: params.url, body: [1], headers: { 'content-type': 'image/x-icon' } }
    throw Error('Failed to fetch')
  })
  expect(await loader(service)()).toMatchObject({ src: 'data:image/x-icon;base64,AQ==' })
})

it('解析前禁用 base 和 link 的资源行为，保留属性与脚本原始文本边界', async () => {
  const html =
    '<BASE href="https://news.google.com/"><LiNk rel="icon" href="/icon.svg?a=1&amp;b=2"><script>"<link rel=icon href=/fake>"</script>'
  const parse = vi.fn()
  const fetch = loader(
    async (_name: string, params: { url: string }) =>
      params.url === 'https://163.com/'
        ? { ok: true, body: [...new TextEncoder().encode(html)] }
        : { ok: true, body: [1], headers: { 'content-type': 'image/png' } },
    [],
    '',
    parse,
  )
  await fetch()
  expect(parse).toHaveBeenCalledOnce()
  const parsed = parse.mock.calls[0][0]
  expect(parsed).toContain('<xtab-icon-base href="https://news.google.com/">')
  expect(parsed).toContain('<xtab-icon-link rel="icon" href="/icon.svg?a=1&amp;b=2">')
  expect(parsed).toContain('<script>"<xtab-icon-link rel=icon href=/fake>"</script>')
  expect(parsed).not.toMatch(/<(?:base|link)(?=[\s/>])/i)
})

it('从跳转后的站点发现 precomposed 图标，协议相对地址使用 HTTPS', async () => {
  const service = vi.fn(async (_name, params) => {
    if (params.url === 'https://163.com/') return { ok: true, url: 'http://www.163.com/', body: [], headers: {} }
    if (params.url === 'https://static.ws.126.net/logo.png')
      return { ok: true, url: params.url, body: [1], headers: { 'content-type': 'image/png' } }
    throw Error('图标地址不正确')
  })
  const fetch = loader(service, [{ rel: 'apple-touch-icon-precomposed', href: '//static.ws.126.net/logo.png' }])
  expect(await fetch()).toMatchObject({ name: '网易', src: 'data:image/png;base64,AQ==' })
})

it('页面跳转后使用最终站点的 HTTPS favicon 路径兜底', async () => {
  const service = vi.fn(async (_name, params) => {
    if (params.url === 'https://163.com/') return { ok: true, url: 'http://portal.163.com/news/', body: [], headers: {} }
    if (params.url === 'https://portal.163.com/favicon.ico')
      return { ok: true, url: params.url, body: [1], headers: { 'content-type': 'image/x-icon' } }
    throw Error('未找到')
  })
  expect(await loader(service)()).toMatchObject({ name: '网易', src: 'data:image/x-icon;base64,AQ==' })
})

it('取消后不再尝试其他候选图标', async () => {
  const controller = new AbortController()
  const fetch = loader(async () => {
    controller.abort()
    throw Error('取消')
  })
  await expect(fetch(controller.signal)).rejects.toThrow('已取消获取')
})

it('获取超过前三个网页图标，按地址和解码内容去重并跳过失败候选', async () => {
  const service = vi.fn(async (_name, params) => {
    if (params.url === 'https://163.com/') return { ok: true, body: [], headers: {} }
    const id = Number(new URL(params.url).pathname.match(/icon-(\d+)\.png/)?.[1])
    if (!id || id === 2) throw Error('不可用图片')
    return { ok: true, body: [id === 5 ? 1 : id], headers: { 'content-type': 'image/png' } }
  })
  const links = [1, 2, 3, 4, 5, 1].map((id) => ({ rel: 'icon', href: '/icon-' + id + '.png' }))
  const result = await loader(service, links)()
  expect(result.icons).toEqual(['data:image/png;base64,AQ==', 'data:image/png;base64,Aw==', 'data:image/png;base64,BA=='])
  expect(result.src).toBe(result.icons[0])
  expect(service.mock.calls.filter(([, p]) => p.url === 'https://163.com/icon-1.png')).toHaveLength(1)
})

it('读取 Manifest 图标，相对路径按最终 Manifest 地址解析并支持页面 base', async () => {
  const service = vi.fn(async (_name, params) => {
    if (params.url === 'https://163.com/') return { ok: true, body: [], headers: {} }
    if (params.url === 'https://cdn.example/app/site.webmanifest')
      return {
        ok: true,
        url: 'https://cdn.example/release/manifest.json',
        body: [...new TextEncoder().encode(JSON.stringify({ icons: [{ src: 'small.png' }, { src: '/large.png' }] }))],
      }
    if (params.url === 'https://cdn.example/release/small.png') return { ok: true, body: [1], headers: { 'content-type': 'image/png' } }
    if (params.url === 'https://cdn.example/large.png') return { ok: true, body: [2], headers: { 'content-type': 'image/png' } }
    throw Error('无此资源')
  })
  const result = await loader(service, [{ rel: 'manifest', href: 'site.webmanifest' }], 'https://cdn.example/app/')()
  expect(result.icons).toEqual(['data:image/png;base64,AQ==', 'data:image/png;base64,Ag=='])
})

it('候选下载最多四路并发，结果稳定排序且最多返回十二张', async () => {
  let active = 0,
    peak = 0
  const service = vi.fn(async (_name, params) => {
    if (params.url === 'https://163.com/') return { ok: true, body: [], headers: {} }
    const id = Number(new URL(params.url).pathname.match(/icon-(\d+)\.png/)?.[1])
    if (!id) throw Error('无此资源')
    active++
    peak = Math.max(peak, active)
    await new Promise((resolve) => setTimeout(resolve, 20 - id))
    active--
    return { ok: true, body: [id], headers: { 'content-type': 'image/png' } }
  })
  const result = await loader(
    service,
    Array.from({ length: 16 }, (_, index) => ({ rel: 'icon', href: '/icon-' + (index + 1) + '.png' })),
  )()
  expect(peak).toBeGreaterThan(1)
  expect(peak).toBeLessThanOrEqual(4)
  expect(result.icons).toHaveLength(12)
  expect(result.icons[0]).toBe('data:image/png;base64,AQ==')
})
