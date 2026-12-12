import { describe, expect, it, vi } from 'vitest'
import { createBootstrapDesktop, type Desktop, type Json } from '../src/native-model'
import { assetPath } from '../src/desktop/layout'
import { createWallpaperRecovery } from '../src/desktop/wallpaper-recovery'
import type { RenderedWallpaper, WallpaperFailure } from '../src/desktop/wallpaper-lifecycle'

/** 用真实桌面快照驱动恢复器，提交模拟 Shell 的同步乐观草稿。 */
function fixture() {
  let desktop = createBootstrapDesktop(),
    blocked = false,
    namespace = 'first'
  const random = vi.fn<(value: Desktop) => Promise<Desktop>>()
  const commit = vi.fn((value: Desktop) => {
    desktop = value
    recovery.changed()
  })
  const recovery = createWallpaperRecovery({ desktop: () => desktop, commit, blocked: () => blocked, namespace: () => namespace, random })
  const select = (wall: Record<string, Json>) => {
    desktop = { ...desktop, baseConfig: { ...desktop.baseConfig, wallpaper: wall } }
    recovery.changed()
  }
  const rendered = (): RenderedWallpaper => {
    const wall = desktop.baseConfig.wallpaper as Record<string, Json>
    return { src: assetPath(String(wall.src)), type: Number(wall.type), thumb: String(wall.thumb || '') }
  }
  const failed = (): WallpaperFailure => ({
    wallpaper: rendered(),
    previous: null,
    error: Error('失败'),
    local: rendered().src.startsWith('opfs:'),
  })
  return {
    recovery,
    random,
    commit,
    select,
    rendered,
    failed,
    desktop: () => desktop,
    block: (value: boolean) => {
      blocked = value
      recovery.changed()
    },
    namespace: (value: string) => {
      namespace = value
      recovery.changed()
    },
  }
}

const media = (src: string, extra: Record<string, Json> = {}) => ({
  src,
  type: 1,
  thumb: src,
  name: src,
  source: 'bing',
  time: 4,
  ...extra,
})

describe('壁纸失败业务恢复', () => {
  it('本机失效优先恢复在线快照，并保留最新桌面、遮罩及轮换分类', async () => {
    const view = fixture()
    view.select(media('previous.jpg', { id: 'metadata', name: '此前选择' }))
    view.recovery.applied(view.rendered())
    view.desktop().storage.wallpaperOnlineFromCloud = media('cloud.jpg', { name: '云端壁纸', time: 6 })
    view.select(media('opfs:missing/item', { type: 2, mask: 0.7, blur: 12, autoCategory: ['bing'] }))
    view.desktop().notes.push('最新笔记')
    expect(await view.recovery.failed(view.failed())).toBe(true)
    expect(view.desktop().baseConfig.wallpaper).toMatchObject({
      src: 'cloud.jpg',
      name: '云端壁纸',
      time: 6,
      mask: 0.7,
      blur: 12,
      autoCategory: ['bing'],
    })
    expect(view.desktop().notes).toContain('最新笔记')
    expect(view.random).not.toHaveBeenCalled()
  })

  it('在线快照非法时恢复上一成功壁纸完整身份元数据；无成功记录使用本地默认', async () => {
    const view = fixture()
    view.select(media('previous.jpg', { name: '上次名称', source: 'custom', time: 3 }))
    view.recovery.applied(view.rendered())
    view.desktop().storage.wallpaperOnlineFromCloud = media('opfs:other/item')
    view.select(media('opfs:missing/item', { type: 2 }))
    await view.recovery.failed(view.failed())
    expect(view.desktop().baseConfig.wallpaper).toMatchObject({ src: 'previous.jpg', name: '上次名称', source: 'custom', time: 3 })
    const fresh = fixture()
    fresh.select(media('opfs:missing/item', { type: 2 }))
    await fresh.recovery.failed(fresh.failed())
    expect((fresh.desktop().baseConfig.wallpaper as Record<string, Json>).src).toBe('/xtab/assets/startup-wallpaper.svg')
  })

  it('远程失败仅随机一次，随机壁纸仍失败时恢复成功记录而不循环', async () => {
    const view = fixture()
    view.select(media('good.jpg'))
    view.recovery.applied(view.rendered())
    view.select(media('broken.jpg'))
    view.random.mockImplementation(async (desktop) => ({
      ...desktop,
      baseConfig: { ...desktop.baseConfig, wallpaper: media('random.jpg') },
    }))
    await view.recovery.failed(view.failed())
    expect((view.desktop().baseConfig.wallpaper as Record<string, Json>).src).toBe('random.jpg')
    await view.recovery.failed(view.failed())
    expect((view.desktop().baseConfig.wallpaper as Record<string, Json>).src).toBe('good.jpg')
    expect(view.random).toHaveBeenCalledOnce()
  })

  it('重复失败合并请求；随机异常和默认也坏都不会无限恢复', async () => {
    const view = fixture()
    view.select(media('broken.jpg'))
    let reject!: (error: Error) => void
    view.random.mockImplementation(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        }),
    )
    const first = view.recovery.failed(view.failed())
    const duplicate = view.recovery.failed(view.failed())
    reject(Error('断网'))
    await Promise.all([first, duplicate])
    expect(view.random).toHaveBeenCalledOnce()
    const commits = view.commit.mock.calls.length
    await view.recovery.failed(view.failed())
    expect(view.commit).toHaveBeenCalledTimes(commits)
    expect(view.random).toHaveBeenCalledOnce()
  })

  it.each(['new', 'aba', 'blocked', 'disposed', 'namespace'])('随机请求期间 %s 变化会拒绝迟到回写', async (change) => {
    const view = fixture()
    view.select(media('broken.jpg'))
    let resolve!: (desktop: Desktop) => void
    view.random.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done
        }),
    )
    const task = view.recovery.failed(view.failed())
    if (change === 'new' || change === 'aba') view.select(media('new.jpg'))
    if (change === 'aba') view.select(media('broken.jpg'))
    if (change === 'blocked') {
      view.block(true)
      view.block(false)
    }
    if (change === 'disposed') view.recovery.dispose()
    if (change === 'namespace') view.namespace('second')
    resolve({ ...view.desktop(), baseConfig: { wallpaper: media('random.jpg') } })
    expect(await task).toBe(false)
    expect(view.commit).not.toHaveBeenCalled()
  })

  it('等待期间修改非壁纸数据，恢复只合并媒体字段到最新桌面', async () => {
    const view = fixture()
    view.select(media('broken.jpg'))
    let resolve!: (desktop: Desktop) => void
    view.random.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done
        }),
    )
    const original = structuredClone(view.desktop())
    const task = view.recovery.failed(view.failed())
    view.desktop().notes.push('等待期间新增')
    ;(view.desktop().baseConfig.wallpaper as Record<string, Json>).mask = 0.8
    resolve({ ...original, baseConfig: { wallpaper: media('random.jpg') } })
    await task
    expect(view.desktop().notes).toContain('等待期间新增')
    expect(view.desktop().baseConfig.wallpaper).toMatchObject({ src: 'random.jpg', mask: 0.8 })
  })

  it('映射后的本地资源可以确认成功，过期 applied 与 failure 不污染恢复记录', async () => {
    const view = fixture()
    view.recovery.applied(view.rendered())
    const old = view.failed()
    view.select(media('broken.jpg'))
    view.recovery.applied(old.wallpaper)
    expect(await view.recovery.failed(old)).toBe(false)
    view.random.mockRejectedValue(Error('断网'))
    await view.recovery.failed(view.failed())
    expect((view.desktop().baseConfig.wallpaper as Record<string, Json>).src).toBe('/xtab/assets/startup-wallpaper.svg')
  })

  it('上一成功本机文件不同于失败项时可恢复，设备变化后不能复用上一设备成功记录', async () => {
    const view = fixture()
    view.select(media('opfs:existing/item'))
    view.recovery.applied(view.rendered())
    view.select(media('opfs:missing/item'))
    await view.recovery.failed(view.failed())
    expect((view.desktop().baseConfig.wallpaper as Record<string, Json>).src).toBe('opfs:existing/item')
    view.namespace('second')
    view.select(media('opfs:missing/other'))
    await view.recovery.failed(view.failed())
    expect((view.desktop().baseConfig.wallpaper as Record<string, Json>).src).toBe('/xtab/assets/startup-wallpaper.svg')
  })

  it('随机没有返回新图时使用宿主默认，新的用户选择允许一次新的随机尝试', async () => {
    let desktop = createBootstrapDesktop()
    desktop.baseConfig.wallpaper = media('broken.jpg')
    const defaults = createBootstrapDesktop()
    defaults.baseConfig.wallpaper = media('configured-default.jpg')
    const random = vi.fn(async (value: Desktop) => value)
    const recovery = createWallpaperRecovery({
      desktop: () => desktop,
      defaults: () => defaults,
      random,
      commit: (value) => {
        desktop = value
        recovery.changed()
      },
    })
    const failure = (src: string): WallpaperFailure => ({
      wallpaper: { src, type: 1, thumb: src },
      previous: null,
      local: false,
      error: Error('失败'),
    })
    expect(await recovery.failed(failure('broken.jpg'))).toBe(true)
    expect((desktop.baseConfig.wallpaper as Record<string, Json>).src).toBe('configured-default.jpg')
    desktop.baseConfig.wallpaper = media('user-choice.jpg')
    recovery.changed()
    await recovery.failed(failure('user-choice.jpg'))
    expect(random).toHaveBeenCalledTimes(2)
  })
})
