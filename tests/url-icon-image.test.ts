import { expect, it, vi } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

/** 网络与图片解码为外部边界，实际执行候选发现、重试和取消逻辑。 */
function loader(service: Function, links: Record<string, string>[] = []) {
  const scope = vm.createContext({
    window: { __XTAB_SERVICE: service },
    URL,
    crypto,
    Blob,
    TextDecoder,
    Uint8Array,
    DOMParser: class {
      parseFromString() {
        return {
          querySelector: (selector: string) => (selector === 'title' ? { textContent: '网易' } : null),
          querySelectorAll: () => links.map((link) => ({ getAttribute: (name: string) => link[name] ?? null })),
        }
      }
    },
  })
  const model = fs.readFileSync('native/script-model.js', 'utf8').replaceAll('export ', '')
  const image = fs
    .readFileSync('native/url-icon-image.js', 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replaceAll('export ', '')
  vm.runInContext(model + '\n' + image + '\nprepareIconImage=async blob=>"data:"+blob.type+";base64,AQ==";', scope)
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

it('从跳转后的站点发现 precomposed 图标，协议相对地址使用 HTTPS', async () => {
  const service = vi.fn(async (_name, params) => {
    if (params.url === 'https://163.com/') return { ok: true, url: 'http://www.163.com/', body: [], headers: {} }
    if (params.url === 'https://static.ws.126.net/logo.png')
      return { ok: true, url: params.url, body: [1], headers: { 'content-type': 'image/png' } }
    throw Error('图标地址不正确')
  })
  const fetch = loader(service, [{ rel: 'apple-touch-icon-precomposed', href: '//static.ws.126.net/logo.png' }])
  expect(await fetch()).toEqual({ name: '网易', src: 'data:image/png;base64,AQ==' })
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
