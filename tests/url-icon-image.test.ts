import { expect, it, vi } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

/** 模拟达到文件大小门槛的图片，首字节区分解码后的图案。 */
function imageBody(id: number, size = 16 * 1024) {
  const body = new Uint8Array(size)
  body[0] = id
  return body
}

/** 网络与图片解码为外部边界，实际执行候选发现、重试和取消逻辑。 */
function loader(
  service: Function,
  links: Record<string, string>[] = [],
  base = '',
  onParse = (_html: string) => {},
  extras: Record<string, any[]> = {},
  resolution = 128,
) {
  const scope = vm.createContext({
    window: { __XTAB_SERVICE: service },
    URL,
    crypto,
    Blob,
    TextDecoder,
    Uint8Array,
    decodeIcon: async (blob: Blob) => ({
      src:
        'data:' +
        blob.type +
        ';base64,' +
        Buffer.from(await blob.arrayBuffer())
          .subarray(0, 1)
          .toString('base64'),
      resolution,
      quality: resolution ** 2,
    }),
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
            querySelectorAll: (selector: string) =>
              (selector === 'xtab-icon-link[rel]' ? links : extras[selector] || []).map((node) => ({
                getAttribute: (name: string) => node[name] ?? null,
                textContent: node.textContent || '',
              })),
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
  return (signal = new AbortController().signal, url = 'https://163.com', injectedService?: Function) =>
    scope.fetchWebsiteIcon(url, signal, injectedService)
}

it('自有桌面注入宿主服务后不访问 iframe 全局服务', async () => {
  const legacy = vi.fn(() => {
    throw Error('不应访问旧服务')
  })
  const own = vi.fn(async (_name, params) => {
    if (params.url === 'https://www.163.com/favicon.ico')
      return { ok: true, body: imageBody(1), headers: { 'content-type': 'image/x-icon' } }
    throw Error('无此资源')
  })
  expect(await loader(legacy)(undefined, 'https://163.com', own)).toMatchObject({ src: 'data:image/x-icon;base64,AQ==' })
  expect(own).toHaveBeenCalled()
  expect(legacy).not.toHaveBeenCalled()
})

it('根域名请求失败后仍能获取 www 站点的 HTTPS 图标', async () => {
  const service = vi.fn(async (_name, params) => {
    if (params.url === 'https://www.163.com/favicon.ico')
      return { ok: true, url: params.url, body: imageBody(1), headers: { 'content-type': 'image/x-icon' } }
    throw Error('Failed to fetch')
  })
  expect(await loader(service)()).toMatchObject({ src: 'data:image/x-icon;base64,AQ==' })
})

it.each(['image/png', 'image/svg+xml'])('按原始文件大小过滤 %s，保留恰好 16KB 和更大的图片', async (type) => {
  const sizes = [16 * 1024 - 1, 16 * 1024, 16 * 1024 + 1]
  const service = async (_name: string, params: any) => {
    if (params.url === 'https://163.com/') return { ok: true, body: [] }
    const id = Number(new URL(params.url).pathname.match(/size-(\d+)/)?.[1])
    if (!id) throw Error('无此图片')
    return { ok: true, body: imageBody(id, sizes[id - 1]), headers: { 'content-type': type, 'content-length': '999999' } }
  }
  const result = await loader(
    service,
    sizes.map((_, i) => ({ rel: 'icon', href: `/size-${i + 1}` })),
  )()
  expect(result.icons).toEqual([`data:${type};base64,Ag==`, `data:${type};base64,Aw==`])
  expect(result.filtered).toBe(1)
})

it('全部图片小于 16KB 时返回低清兜底并保留网站标题', async () => {
  const service = async (_name: string, params: any) => {
    if (params.url === 'https://163.com/') return { ok: true, body: [] }
    if (params.url.endsWith('/favicon.ico')) return { ok: true, body: imageBody(1, 16383) }
    throw Error('无此图片')
  }
  expect(await loader(service)()).toMatchObject({ name: '网易', lowQuality: true, src: 'data:image/x-icon;base64,AQ==' })
})

it('解析前禁用 base 和 link 的资源行为，保留属性与脚本原始文本边界', async () => {
  const html =
    '<BASE href="https://news.google.com/"><LiNk rel="icon" href="/icon.svg?a=1&amp;b=2"><script>"<link rel=icon href=/fake>"</script>'
  const parse = vi.fn()
  const fetch = loader(
    async (_name: string, params: { url: string }) =>
      params.url === 'https://163.com/'
        ? { ok: true, body: [...new TextEncoder().encode(html)] }
        : { ok: true, body: imageBody(1), headers: { 'content-type': 'image/png' } },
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
      return { ok: true, url: params.url, body: imageBody(1), headers: { 'content-type': 'image/png' } }
    throw Error('图标地址不正确')
  })
  const fetch = loader(service, [{ rel: 'apple-touch-icon-precomposed', href: '//static.ws.126.net/logo.png' }])
  expect(await fetch()).toMatchObject({ name: '网易', src: 'data:image/png;base64,AQ==' })
})

it('页面跳转后使用最终站点的 HTTPS favicon 路径兜底', async () => {
  const service = vi.fn(async (_name, params) => {
    if (params.url === 'https://163.com/') return { ok: true, url: 'http://portal.163.com/news/', body: [], headers: {} }
    if (params.url === 'https://portal.163.com/favicon.ico')
      return { ok: true, url: params.url, body: imageBody(1), headers: { 'content-type': 'image/x-icon' } }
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

it('子页面不可访问时继续读取站点首页的图标声明', async () => {
  const service = vi.fn(async (_name, params) => {
    if (params.url === 'https://163.com/') return { ok: true, body: [] }
    if (params.url === 'https://163.com/home-logo.svg')
      return { ok: true, body: imageBody(1), headers: { 'content-type': 'image/svg+xml' } }
    throw Error('无此资源')
  })
  const result = await loader(service, [{ rel: 'icon', href: '/home-logo.svg' }])(undefined, 'https://163.com/article/1')
  expect(result.icons).toEqual(['data:image/svg+xml;base64,AQ=='])
  expect(service.mock.calls.some(([, params]) => params.url === 'https://163.com/')).toBe(true)
})

it('获取超过前三个网页图标，按地址和解码内容去重并跳过失败候选', async () => {
  const service = vi.fn(async (_name, params) => {
    if (params.url === 'https://163.com/') return { ok: true, body: [], headers: {} }
    const id = Number(new URL(params.url).pathname.match(/icon-(\d+)\.png/)?.[1])
    if (!id || id === 2 || id > 5) throw Error('不可用图片')
    return { ok: true, body: imageBody(id === 5 ? 1 : id), headers: { 'content-type': 'image/png' } }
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
    if (params.url === 'https://cdn.example/release/small.png')
      return { ok: true, body: imageBody(1), headers: { 'content-type': 'image/png' } }
    if (params.url === 'https://cdn.example/large.png') return { ok: true, body: imageBody(2), headers: { 'content-type': 'image/png' } }
    throw Error('无此资源')
  })
  const result = await loader(service, [{ rel: 'manifest', href: 'site.webmanifest' }], 'https://cdn.example/app/')()
  expect(result.icons).toEqual(['data:image/png;base64,AQ==', 'data:image/png;base64,Ag=='])
})

it('扩大获取数量，最多六路并发且返回二十四张清晰图标', async () => {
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
    return { ok: true, body: imageBody(id), headers: { 'content-type': 'image/png' } }
  })
  const result = await loader(
    service,
    Array.from({ length: 30 }, (_, index) => ({ rel: 'icon', href: '/icon-' + (index + 1) + '.png' })),
  )()
  expect(peak).toBeGreaterThan(1)
  expect(peak).toBeLessThanOrEqual(6)
  expect(result.icons).toHaveLength(24)
  expect(result.icons[0]).toBe('data:image/png;base64,AQ==')
})

it('全部图片低于实际分辨率门槛时返回低清候选，不信任声明尺寸', async () => {
  const service = async (_name: string, params: any) => ({
    ok: true,
    body: params.url === 'https://163.com/' ? [] : imageBody(1),
    headers: { 'content-type': 'image/png' },
  })
  expect(await loader(service, [{ rel: 'icon', href: '/large.png', sizes: '512x512' }], '', () => {}, {}, 32)()).toMatchObject({
    lowQuality: true,
    icons: ['data:image/png;base64,AQ=='],
  })
})

it('静态只有小图时渲染目标页，以动态高清图替换低清候选', async () => {
  const calls: string[] = []
  const service = async (name: string, params: any) => {
    calls.push(name)
    if (name === 'websiteIconRender')
      return {
        name: '动态标题',
        url: 'https://163.com/app/',
        icons: [{ href: 'https://cdn.example/dynamic.png', sizes: '192x192' }],
        manifests: [],
      }
    if (params.url === 'https://163.com/') return { ok: true, body: [] }
    if (params.url.endsWith('/favicon.ico')) return { ok: true, body: imageBody(1, 15086) }
    if (params.url === 'https://cdn.example/dynamic.png') return { ok: true, body: imageBody(2), headers: { 'content-type': 'image/png' } }
    throw Error('不存在')
  }
  expect(await loader(service)()).toMatchObject({ lowQuality: false, icons: ['data:image/png;base64,Ag=='] })
  expect(calls.filter((name) => name === 'websiteIconRender')).toHaveLength(1)
})

it('已有高清不打开临时页；动态失败时保留静态小图', async () => {
  let rendered = 0
  let size = 16384
  const service = async (name: string, params: any) => {
    if (name === 'websiteIconRender') {
      rendered++
      throw Error('注入被阻止')
    }
    if (params.url === 'https://163.com/') return { ok: true, body: [] }
    if (params.url.endsWith('/favicon.ico')) return { ok: true, body: imageBody(1, size) }
    throw Error('不存在')
  }
  expect(await loader(service)()).toMatchObject({ lowQuality: false })
  expect(rendered).toBe(0)
  size = 15086
  expect(await loader(service)()).toMatchObject({ lowQuality: true })
  expect(rendered).toBe(1)
})

it('动态清单按最终地址解析图片，取消渲染时向后台传递同一请求标识', async () => {
  const controller = new AbortController()
  let cancel = false,
    renderKey = '',
    abortedKey = ''
  const service = async (name: string, params: any): Promise<any> => {
    if (name === 'websiteIconRender') {
      if (params.action === 'abort') {
        abortedKey = params.requestKey
        return
      }
      renderKey = params.requestKey
      if (cancel) {
        controller.abort()
        throw Error('已取消')
      }
      return { url: 'https://163.com/app/', icons: [], manifests: ['./site.webmanifest'] }
    }
    if (params.url === 'https://163.com/app/site.webmanifest')
      return {
        ok: true,
        url: 'https://cdn.example/release/manifest.json',
        body: [...new TextEncoder().encode('{"icons":[{"src":"icon.png"}]}')],
      }
    if (params.url === 'https://cdn.example/release/icon.png')
      return { ok: true, body: imageBody(3), headers: { 'content-type': 'image/png' } }
    throw Error('静态资源不存在')
  }
  expect(await loader(service)()).toMatchObject({ lowQuality: false, icons: ['data:image/png;base64,Aw=='] })
  cancel = true
  await expect(loader(service)(controller.signal)).rejects.toThrow('已取消获取')
  expect(abortedKey).toBe(renderKey)
  expect(abortedKey).not.toBe('')
})

it('大量失效静态声明不会挤掉动态发现的高清图片', async () => {
  const service = async (name: string, params: any) => {
    if (name === 'websiteIconRender') return { url: 'https://163.com/', icons: [{ href: '/dynamic.png' }], manifests: [] }
    if (params.url === 'https://163.com/') return { ok: true, body: [] }
    if (params.url === 'https://163.com/dynamic.png') return { ok: true, body: imageBody(4), headers: { 'content-type': 'image/png' } }
    throw Error('声明已过期')
  }
  const links = Array.from({ length: 256 }, (_, i) => ({ rel: 'icon', href: `/expired-${i}.png` }))
  expect(await loader(service, links)()).toMatchObject({ lowQuality: false, icons: ['data:image/png;base64,BA=='] })
})

it('补充页面 Logo、响应式 Logo、磁贴和结构化 Logo，不收集普通文章图片', async () => {
  const paths = ['/brand/logo.png', '/brand/logo@2x.png', '/tile.png', '/structured.svg']
  const service = async (_name: string, params: any) => {
    if (params.url === 'https://163.com/') return { ok: true, body: [] }
    const index = paths.indexOf(new URL(params.url).pathname)
    if (index < 0) throw Error('无此图片')
    return { ok: true, body: imageBody(index + 1), headers: { 'content-type': 'image/png' } }
  }
  const result = await loader(service, [], '', () => {}, {
    img: [
      { src: '/brand/logo.png', alt: 'site logo', srcset: '/brand/logo@2x.png 2x' },
      { src: '/article.jpg', alt: '文章图片' },
    ],
    meta: [
      { name: 'msapplication-TileImage', content: '/tile.png' },
      { property: 'og:image', content: '/article.jpg' },
    ],
    'script[type="application/ld+json"]': [
      { textContent: JSON.stringify({ '@graph': [{ '@type': 'Organization', logo: { contentUrl: '/structured.svg' } }] }) },
    ],
  })()
  expect(result.icons).toHaveLength(4)
})

it('探测常见高清图标路径，并且不被早到的六十四个小图声明挤掉高清图', async () => {
  const calls: string[] = []
  const service = async (_name: string, params: any) => {
    calls.push(params.url)
    if (params.url === 'https://163.com/') return { ok: true, body: [] }
    if (params.url === 'https://163.com/hd.png' || params.url === 'https://163.com/android-chrome-192x192.png')
      return { ok: true, body: imageBody(params.url.includes('hd') ? 1 : 2), headers: { 'content-type': 'image/png' } }
    throw Error('无此图标')
  }
  const links = [
    ...Array.from({ length: 64 }, (_, i) => ({ rel: 'icon', href: `/low-${i}.png`, sizes: '16x16' })),
    { rel: 'icon', href: '/hd.png', sizes: '192x192' },
  ]
  const result = await loader(service, links)()
  expect(result.icons).toHaveLength(2)
  expect(calls.filter((url) => url !== 'https://163.com/').length).toBeLessThanOrEqual(70)
})
