import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { compileScript, parse } from 'vue/compiler-sfc'
import {
  listLocalWallpapers,
  releasePickerWallpaperUrls,
  removeLocalWallpaper,
  resolvePickerWallpaper,
  saveLocalWallpaper,
} from '../src/desktop/wallpaper-local'
import { applyDesktopWallpaper } from '../src/desktop/wallpaper-picker'
import { createDesktop } from '../src/native-model'

/** 最小 OPFS 文件系统模拟，验证旧清单兼容和目录边界。 */
function filesystem(count = 1) {
  const files = new Map<string, Blob>()
  const items = Array.from({ length: count }, (_, index) => ({
    id: `item${index}`,
    kind: 'image',
    name: `本机${index}`,
    mime: 'image/png',
    updatedAt: index,
  }))
  const prefix = 'xtab-wallpaper-account%3A1'
  files.set(`${prefix}/manifest.json`, new Blob([JSON.stringify({ items })]))
  for (const item of items) {
    files.set(`${prefix}/items/${item.id}/file`, new Blob(['image'], { type: 'image/png' }))
    files.set(`${prefix}/items/${item.id}/poster.jpg`, new Blob(['poster'], { type: 'image/jpeg' }))
  }
  const directory = (path: string): unknown => ({
    getDirectoryHandle: async (name: string) => directory(path ? `${path}/${name}` : name),
    getFileHandle: async (name: string, options?: { create?: boolean }) => {
      const key = `${path}/${name}`
      if (!files.has(key) && !options?.create) throw new DOMException('missing', 'NotFoundError')
      return {
        getFile: async () => files.get(key),
        createWritable: async () => ({ write: async (blob: Blob) => files.set(key, blob), close: async () => {} }),
      }
    },
    removeEntry: async (name: string) => {
      for (const key of files.keys()) if (key.startsWith(`${path}/${name}/`)) files.delete(key)
    },
  })
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => directory('') } })
  return files
}
afterEach(() => {
  releasePickerWallpaperUrls()
  vi.unstubAllGlobals()
})

describe('本机壁纸存储兼容', () => {
  it('读取原版 manifest/items 结构，opfs 稳定地址解析为同一组对象地址', async () => {
    filesystem()
    const [item] = await listLocalWallpapers('account%3A1')
    expect(item).toMatchObject({ id: 'item0', name: '本机0', source: 'local-image', localPath: 'opfs:xtab-wallpaper-account%3A1/item0' })
    expect(item!.src).toMatch(/^blob:/)
    const resolved = await resolvePickerWallpaper({ src: item!.localPath + '?t=123', thumb: item!.localThumb })
    expect(resolved).toEqual({ src: item!.src, thumb: item!.thumb })
    const snapshot = applyDesktopWallpaper(createDesktop(), item!)
    expect(snapshot.baseConfig.wallpaper).toMatchObject({ src: item!.localPath, thumb: item!.localThumb })
    expect(JSON.stringify(snapshot.baseConfig.wallpaper)).not.toContain('blob:')
  })

  it('删除指定条目更新清单和释放对应文件，不触碰其他记录', async () => {
    const files = filesystem(2)
    await listLocalWallpapers('account%3A1')
    await removeLocalWallpaper('account%3A1', 'item0')
    expect((await listLocalWallpapers('account%3A1')).map((item) => item.id)).toEqual(['item1'])
    expect(files.has('xtab-wallpaper-account%3A1/items/item1/file')).toBe(true)
    expect(files.has('xtab-wallpaper-account%3A1/items/item0/file')).toBe(false)
    await expect(resolvePickerWallpaper({ src: 'opfs:xtab-wallpaper-account%3A1/item0' })).rejects.toThrow('文件不存在')
  })

  it('已达七张时拒绝新增，保留原清单；非法分区和超大视频被拒绝', async () => {
    const files = filesystem(7),
      original = await files.get('xtab-wallpaper-account%3A1/manifest.json')!.text()
    await expect(saveLocalWallpaper('account%3A1', new File(['data'], 'test.png', { type: 'image/png' }))).rejects.toThrow('最多保存 7 个')
    expect(await files.get('xtab-wallpaper-account%3A1/manifest.json')!.text()).toBe(original)
    await expect(listLocalWallpapers('../other')).rejects.toThrow('分区无效')
    await expect(
      saveLocalWallpaper('account%3A1', { name: 'large.mp4', type: 'video/mp4', size: 201 * 1024 * 1024 } as File),
    ).rejects.toThrow('200MB')
  })

  it('真实 Vue 模板可编译，防止格式化后的多语句事件阻断桌面启动', () => {
    for (const filename of [
      'src/desktop/DesktopWallpaperPicker.vue',
      'src/desktop/wallpaper-switch.vue',
      'src/desktop/wallpaper-confirm.vue',
      'src/desktop/wallpaper-rotation.vue',
    ]) {
      const { descriptor } = parse(readFileSync(filename, 'utf8'), { filename })
      expect(() => compileScript(descriptor, { id: 'wallpaper-test', inlineTemplate: true })).not.toThrow()
    }
  })
})
