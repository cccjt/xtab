import { referencePath } from '../tools/reference-path.mjs'
import { afterEach, expect, it, vi } from 'vitest'
import fs from 'node:fs'

// 壁纸服务会引入 auth 的 ApiError；这里只保留错误类型，避免测试加载真实请求层。
vi.mock('../src/auth', () => ({ api: vi.fn(), ApiError: class extends Error {} }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.resetModules()
})

/** 模拟已登录会话，上传接口只读取 token。 */
function stubSession() {
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (key === 'xtab:session' ? JSON.stringify({ token: 'test-token' }) : null),
  })
}

it('MP4 壁纸按视频类型上传，返回 type=2 与绝对地址', async () => {
  stubSession()
  const id = 'a'.repeat(32)
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      code: 200,
      data: { id, url: `/xtab/wallpapers/images/${id}`, thumb: `/xtab/wallpapers/images/${id}`, type: 2 },
    }),
  })
  vi.stubGlobal('fetch', fetchMock)
  const { uploadWallpaper } = await import('../src/wallpaper-service')

  const file = new File([new Uint8Array(16)], 'demo.mp4', { type: 'video/mp4' })
  await expect(uploadWallpaper(file)).resolves.toMatchObject({
    id,
    type: 2,
    url: `https://api.ycwlsoft.com/xtab/wallpapers/images/${id}`,
    thumb: `https://api.ycwlsoft.com/xtab/wallpapers/images/${id}`,
  })
  const body = fetchMock.mock.calls[0][1] as RequestInit
  expect(body.body).toBeInstanceOf(FormData)
  expect((body.body as FormData).get('file')).toBeInstanceOf(File)
})

it('非 MP4 视频仍被拒绝，错误文案包含图片与 MP4', async () => {
  stubSession()
  const { uploadWallpaper } = await import('../src/wallpaper-service')
  const file = new File([new Uint8Array(16)], 'demo.webm', { type: 'video/webm' })
  await expect(uploadWallpaper(file)).rejects.toThrow('仅支持 JPG、PNG、WebP、GIF、AVIF 图片或 MP4 视频')
})

it('交付的壁纸库接受 MP4，并按 type 标记云端视频', () => {
  const index = fs.readFileSync(referencePath('public/xtab/chunks/index-CnFXHz1c.js'), 'utf8')
  expect(index).toContain('video/mp4')
  expect(index).toContain('const file=video?raw:')
  expect(index).toContain('2==E(a).wallpaper.type')

  const localVideo = fs.readFileSync(referencePath('public/xtab/chunks/localVideo-DdtOwsjc.js'), 'utf8')
  expect(localVideo).toContain('kind:Number(t.type)===2?"video":"image"')
})
