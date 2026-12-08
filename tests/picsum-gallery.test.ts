import { afterEach, expect, it, vi } from 'vitest'
// @ts-expect-error 原生交付组件使用 JavaScript。
import { createPicsumGallery } from '../native/picsum-gallery.js'
afterEach(() => vi.unstubAllGlobals())
/** 直接运行组件交互逻辑，不使用真实账号或写入用户桌面。 */
function gallery(service: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('window', { __XTAB_SERVICE: service })
  const h = (tag: any, props: any, children: any) => ({ tag, props, children })
  const component = createPicsumGallery({ ref: (value: any) => ({ value }), h }, 'WallpaperCard')
  return component.setup()
}
const item = {
  _id: 'picsum-42',
  raw: 'https://picsum.photos/id/42/1920/1440',
  thumb: 'https://picsum.photos/id/42/480/270',
  name: '作者',
  type: 1,
}
const tick = async () => {
  await Promise.resolve()
  await Promise.resolve()
}
it('固定图片传入现有选图卡片，翻页请求按页递增，末页禁用下一页', async () => {
  const service = vi
    .fn()
    .mockResolvedValueOnce({ status: 'ok', data: [item], hasMore: true })
    .mockResolvedValueOnce({ status: 'ok', data: [], hasMore: false })
  const render = gallery(service)
  await tick()
  expect(
    render().children.find((child: any) => child?.props?.class?.includes('picsum-gallery-grid')).children[0].children[0].props,
  ).toMatchObject({ src: item.raw, thumb: item.thumb, source: 'picsum' })
  const footer = render().children.at(-1)
  expect(footer.children[0].props.disabled).toBe(true)
  await footer.children[2].props.onClick()
  expect(service).toHaveBeenLastCalledWith('wallpaper', { action: 'picsum', page: 2, size: 24 })
  expect(render().children.at(-1).children[2].props.disabled).toBe(true)
})
it('翻页失败保留当前图片，重试请求失败的页码', async () => {
  const service = vi
    .fn()
    .mockResolvedValueOnce({ status: 'ok', data: [item], hasMore: true })
    .mockRejectedValueOnce(Error('网络不可用'))
    .mockResolvedValueOnce({ status: 'ok', data: [], hasMore: false })
  const render = gallery(service)
  await tick()
  await render().children.at(-1).children[2].props.onClick()
  expect(render().children.find((child: any) => child?.props?.class?.includes('picsum-gallery-grid')).children).toHaveLength(1)
  expect(render().children.at(-1).children[1].children).toBe('第 1 页')
  const retry = render()
    .children.flatMap((child: any) => child?.children || [])
    .find((child: any) => child?.props?.onClick)
  await retry!.props.onClick()
  expect(service).toHaveBeenLastCalledWith('wallpaper', { action: 'picsum', page: 2, size: 24 })
})
