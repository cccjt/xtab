import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRenderer, h, nextTick, reactive, ssrContextKey } from 'vue'
import DesktopWallpaper from '../src/desktop/DesktopWallpaper.vue'
import { resolvePickerWallpaper } from '../src/desktop/wallpaper-local'
import * as wallpaperPreview from '../src/desktop/wallpaper-preview'

// 壁纸没有可见 Vue 模板；测试只执行真实 setup/生命周期，避免 SSR 编译模板警告。
DesktopWallpaper.render = () => null

vi.mock('../src/desktop/wallpaper-local', () => ({
  resolvePickerWallpaper: vi.fn(async ({ src, thumb }) => {
    if (src.startsWith('opfs:missing')) throw Error('本地壁纸文件不存在')
    return { src, thumb }
  }),
}))

/** 最小媒体 DOM 保留真实事件，测试运行实际 Vue 组件与预加载代码。 */
class Element extends EventTarget {
  children: Element[] = []
  parent: Element | null = null
  shadowRoot?: Element
  className = ''
  textContent = ''
  attrs = new Map<string, string>()
  style = { cssText: '', background: '', backgroundImage: '', setProperty: vi.fn(), removeProperty: vi.fn() }
  classList = {
    add: (value: string) => {
      this.className += ' ' + value
    },
    remove: (value: string) => {
      this.className = this.className
        .split(' ')
        .filter((item) => item !== value)
        .join(' ')
    },
    contains: (value: string) => this.className.split(' ').includes(value),
  }
  autoplay = false
  muted = false
  loop = false
  playsInline = false
  onloadeddata: (() => void) | null = null
  preload = ''
  poster = ''
  load = vi.fn()
  pause = vi.fn()
  play = vi.fn(async () => {})
  constructor(public tag = 'div') {
    super()
  }
  set src(value: string) {
    this.attrs.set('src', value)
  }
  get src() {
    return this.attrs.get('src') || ''
  }
  getAttribute(key: string) {
    return this.attrs.get(key) ?? null
  }
  setAttribute(key: string, value: string) {
    this.attrs.set(key, value)
  }
  removeAttribute(key: string) {
    this.attrs.delete(key)
  }
  attachShadow() {
    return (this.shadowRoot = new Element('shadow'))
  }
  append(...items: Element[]) {
    for (const item of items) {
      item.parent = this
      this.children.push(item)
    }
  }
  replaceChildren(...items: Element[]) {
    this.children = []
    this.append(...items)
  }
  querySelector(tag: string): Element | null {
    return this.children.find((item) => item.tag === tag) || null
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((item) => item !== this)
  }
}

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((dispose) => dispose())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** 连续冲刷 Vue watcher 与媒体 Promise，避免依赖真实等待时间。 */
async function flush() {
  for (let index = 0; index < 8; index++) await nextTick()
}

async function mount(source = 'first.jpg', type = 1, thumb = '') {
  const nodes: Element[] = []
  const body = new Element('body')
  const doc = Object.assign(new EventTarget(), {
    body,
    hidden: false,
    createElement: (tag: string) => {
      const node = new Element(tag)
      nodes.push(node)
      return node
    },
  })
  class Image extends Element {
    constructor() {
      super('img')
      nodes.push(this)
    }
  }
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('HTMLElement', Element)
  vi.stubGlobal('HTMLVideoElement', class {})
  vi.stubGlobal('Image', Image)
  vi.stubGlobal('customElements', { get: () => true, define() {} })
  const props = reactive({ source, type, thumb, blur: 0, mask: 0 })
  const events = { colors: vi.fn(), failure: vi.fn(), start: vi.fn(), end: vi.fn(), ready: vi.fn(), applied: vi.fn() }
  const renderer = createRenderer<Element, Element>({
    createElement: (tag) => new Element(tag),
    createComment: () => new Element(),
    createText: () => new Element(),
    setText() {},
    setElementText() {},
    patchProp() {},
    parentNode: (node) => node.parent,
    nextSibling: () => null,
    insert: (node, parent) => parent.append(node),
    remove: (node) => node.remove(),
    insertStaticContent: (_text, parent) => {
      const node = new Element()
      parent.append(node)
      return [node, node]
    },
  })
  const app = renderer.createApp({
    render: () =>
      h(DesktopWallpaper, {
        ...props,
        onColors: events.colors,
        onFailure: events.failure,
        onSwitchStart: events.start,
        onSwitchEnd: events.end,
        onReady: events.ready,
        onApplied: events.applied,
      }),
  })
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount(new Element())
  let alive = true
  const dispose = () => {
    if (alive) {
      alive = false
      app.unmount()
    }
  }
  cleanups.push(dispose)
  await flush()
  const background = body.children[0]!.shadowRoot!.children[0]!
  const probe = (src: string) => nodes.find((node) => node.src === src && !node.parent)
  const finish = async (src: string, event = 'load') => {
    const media = probe(src)
    expect(media, `壁纸 ${src} 必须先探测媒体`).toBeDefined()
    media!.dispatchEvent(new Event(event))
    await flush()
  }
  return { props, events, background, body, doc, probe, finish, dispose }
}

describe('桌面壁纸真实生命周期', () => {
  it('已解码的视频直接接管播放，不再创建第二个视频解码器', async () => {
    const view = await mount('video.mp4', 2)
    const decoded = view.probe('video.mp4')!
    await view.finish('video.mp4', 'loadeddata')
    expect(view.background.querySelector('video')).toBe(decoded)
    expect(decoded.src).toBe('video.mp4')
    expect(decoded.load).not.toHaveBeenCalled()
    expect(decoded.play).toHaveBeenCalledOnce()
  })

  it('页面离开释放播放和在途探测，BFCache 返回后恢复当前壁纸', async () => {
    const view = await mount('video.mp4', 2)
    await view.finish('video.mp4', 'loadeddata')
    const video = view.background.querySelector('video')!
    view.props.source = 'pending.mp4'
    await flush()
    const probe = view.probe('pending.mp4')!
    window.dispatchEvent(new Event('pagehide'))
    await flush()
    expect(video.src).toBe('')
    expect(probe.src).toBe('')
    const applied = view.events.applied.mock.calls.length
    probe.dispatchEvent(new Event('loadeddata'))
    window.dispatchEvent(new Event('xtab:media-updated'))
    await flush()
    expect(view.events.applied).toHaveBeenCalledTimes(applied)
    expect(view.probe('pending.mp4')).toBeUndefined()
    window.dispatchEvent(new Event('pageshow'))
    await flush()
    await view.finish('pending.mp4', 'loadeddata')
    expect(view.background.querySelector('video')?.src).toBe('pending.mp4')
    expect(view.events.failure).not.toHaveBeenCalled()
  })
  it('旧下载失败前收到统一配置新凭证，完成失败后仍会重试且不覆盖选择', async () => {
    let rejectDownload!: (error: Error) => void
    let failed = false
    const oldDownload = new Promise<void>((_done, reject) => {
      rejectDownload = reject
    })
    vi.mocked(resolvePickerWallpaper).mockImplementation(async (_wall, _owner, cacheOnly) => {
      if (cacheOnly) return { src: '', thumb: '' }
      if (!failed) await oldDownload
      return { src: 'blob:fresh-config', thumb: '' }
    })
    const view = await mount('https://example.com/wall.jpg')
    window.dispatchEvent(new Event('xtab:wallpaper-access-updated'))
    await flush()
    failed = true
    rejectDownload(Error('old signature expired'))
    await vi.waitFor(() => expect(view.probe('blob:fresh-config')).toBeDefined())
    await view.finish('blob:fresh-config')
    expect(view.props.source).toBe('https://example.com/wall.jpg')
    expect(view.events.failure).not.toHaveBeenCalled()
  })
  it.each(['blob:renewed-content', 'https://no-cors.example.com/wall.jpg'])(
    '后台解析到%s时即使旧缓存键未命中也能显示',
    async (resolved) => {
      let finishDownload!: () => void
      vi.mocked(resolvePickerWallpaper).mockImplementation(async (_wall, _owner, cacheOnly) => {
        if (cacheOnly) return { src: '', thumb: '' }
        await new Promise<void>((done) => {
          finishDownload = done
        })
        return { src: resolved, thumb: '' }
      })
      const view = await mount('https://example.com/old-key.jpg')
      finishDownload()
      await flush()
      await view.finish(resolved)
      expect(view.events.applied).toHaveBeenCalledOnce()
      expect(view.events.failure).not.toHaveBeenCalled()
    },
  )

  it('旧壁纸后台下载迟到不能覆盖新选择', async () => {
    let finishDownload!: () => void
    vi.mocked(resolvePickerWallpaper).mockImplementation(async (wall, _owner, cacheOnly) => {
      if (wall.src === 'blob:selected') return { src: wall.src, thumb: '' }
      if (cacheOnly) return { src: '', thumb: '' }
      await new Promise<void>((done) => {
        finishDownload = done
      })
      return { src: 'blob:obsolete', thumb: '' }
    })
    const view = await mount('https://example.com/old.jpg')
    view.props.source = 'blob:selected'
    await flush()
    await view.finish('blob:selected')
    finishDownload()
    await flush()
    expect(view.probe('blob:obsolete')).toBeUndefined()
    expect(view.events.applied).toHaveBeenCalledExactlyOnceWith({ src: 'blob:selected', type: 1, thumb: '' })
  })

  it('缺少缓存的下载留在后台，完成后只读缓存显示且不触发故障换图', async () => {
    let cached = false
    let finishDownload!: () => void
    const resolve = vi.mocked(resolvePickerWallpaper).mockImplementation(async (_wall, _owner, cacheOnly) => {
      if (cacheOnly) return { src: cached ? 'blob:downloaded' : '', thumb: '' }
      await new Promise<void>((done) => {
        finishDownload = done
      })
      cached = true
      return { src: 'blob:downloaded', thumb: '' }
    })
    const view = await mount('https://example.com/missing.jpg')
    expect(view.events.ready).toHaveBeenCalledOnce()
    expect(view.background.style.backgroundImage).toBe('')
    expect(view.background.classList.contains('painted')).toBe(false)
    expect(view.events.failure).not.toHaveBeenCalled()
    finishDownload()
    await flush()
    await view.finish('blob:downloaded')
    expect(view.background.classList.contains('painted')).toBe(true)
    expect(view.events.applied).toHaveBeenCalledOnce()
    expect(resolve.mock.calls.filter((call) => call[2] === false)).toHaveLength(1)
  })

  it('视频命中缓存先显示本地封面，解码首帧不阻塞默认画面切换', async () => {
    vi.useFakeTimers()
    const view = await mount('blob:cached-video', 2, 'blob:cached-poster')
    await view.finish('blob:cached-poster')
    expect(view.background.style.backgroundImage).toContain('blob:cached-poster')
    expect(view.events.applied).not.toHaveBeenCalled()
    await view.finish('blob:cached-video', 'loadeddata')
    const video = view.background.querySelector('video')!
    expect(video.src).toBe('blob:cached-video')
    expect(view.background.style.background).toContain('blob:cached-poster')
    // 首帧探测节点直接显示，不再等待第二次 loadeddata。
    expect(video.classList.contains('pending')).toBe(false)
    expect(view.background.classList.contains('painted')).toBe(true)
    await vi.advanceTimersByTimeAsync(680)
    expect(view.background.style.background).toBe('none')
    expect(video.getAttribute('poster')).toBeNull()
  })

  it.each([1, 2])('官方同ID媒体实际类型变为%s时，全局通知按解析类型比较而不重复应用', async (actualType) => {
    const source = 'https://api.ycwlsoft.com/xtab/wallpapers/official/media/' + 'a'.repeat(32)
    vi.spyOn(wallpaperPreview, 'resolveWallpaperPreview').mockResolvedValue({ src: 'blob:actual-media', thumb: '', type: actualType })
    const view = await mount(source, actualType === 1 ? 2 : 1)
    await view.finish('blob:actual-media', actualType === 2 ? 'loadeddata' : 'load')
    expect(view.background.querySelector('video') !== null).toBe(actualType === 2)
    for (let i = 0; i < 3; i++) {
      window.dispatchEvent(new Event('xtab:media-updated'))
      await flush()
    }
    expect(view.probe('blob:actual-media')).toBeUndefined()
    expect(view.events.applied).toHaveBeenCalledOnce()
    expect(view.events.start).not.toHaveBeenCalled()
  })
  it('无关图标通知不取消正在加载的壁纸，全局通知合并到加载完成后', async () => {
    const source = 'https://example.com/wall.jpg'
    const view = await mount(source)
    const probe = view.probe(source)!
    for (let i = 0; i < 5; i++) {
      window.dispatchEvent(new CustomEvent('xtab:media-updated', { detail: { source: '/media/catalog/' + i + '.svg' } }))
      window.dispatchEvent(new Event('xtab:media-updated'))
    }
    await flush()
    expect(view.probe(source)).toBe(probe)
    expect(probe.src).toBe(source)
    expect(view.events.start).not.toHaveBeenCalled()
    await view.finish(source)
    expect(view.events.applied).toHaveBeenCalledOnce()
    expect(view.events.start).not.toHaveBeenCalled()
    expect(view.probe(source)).toBeUndefined()
  })
  it('当前视频地址不变的全局版本通知不再次解码或播放，实际更新才切换', async () => {
    const source = 'https://example.com/wall.mp4'
    const view = await mount(source, 2)
    await view.finish(source, 'loadeddata')
    const video = view.background.querySelector('video')!
    const plays = video.play.mock.calls.length
    window.dispatchEvent(new Event('xtab:media-updated'))
    await flush()
    expect(view.probe(source)).toBeUndefined()
    expect(video.play).toHaveBeenCalledTimes(plays)
    expect(view.events.start).not.toHaveBeenCalled()
    vi.mocked(resolvePickerWallpaper).mockResolvedValueOnce({ src: 'blob:updated-video', thumb: '' })
    window.dispatchEvent(new CustomEvent('xtab:media-updated', { detail: { source } }))
    await flush()
    await view.finish('blob:updated-video', 'loadeddata')
    expect(video.src).toBe('')
    expect(view.background.querySelector('video')?.src).toBe('blob:updated-video')
    expect(view.events.start).toHaveBeenCalledOnce()
    expect(view.events.applied).toHaveBeenCalledTimes(2)
  })
  it.each(['/xtab/offline/42ed4e6abd053fb5.jpg', 'chrome-extension://example/media/offline/42ed4e6abd053fb5.jpg'])(
    '规范素材通知匹配旧路径与扩展绝对地址：%s',
    async (source) => {
      vi.stubGlobal('location', { protocol: 'chrome-extension:', host: 'example' })
      const view = await mount(source)
      await view.finish(source)
      vi.mocked(resolvePickerWallpaper).mockResolvedValueOnce({ src: 'blob:new-media', thumb: '' })
      window.dispatchEvent(new CustomEvent('xtab:media-updated', { detail: { source: '/media/offline/42ed4e6abd053fb5.jpg' } }))
      await flush()
      await view.finish('blob:new-media')
      expect(view.background.style.cssText).toContain('blob:new-media')
      expect(view.events.applied).toHaveBeenCalledTimes(2)
    },
  )
  it('首次媒体未完成或失败时保持透明，不覆盖入口已恢复的壁纸预览', async () => {
    const view = await mount('https://example.com/slow.jpg')
    expect(view.background.style.backgroundImage).toBe('')
    await view.finish('https://example.com/slow.jpg', 'error')
    expect(view.background.style.backgroundImage).toBe('')
    expect(view.events.applied).not.toHaveBeenCalled()
  })
  it('首次普通壁纸预加载成功后确认应用，保留已有配色且不触发切换动画事件', async () => {
    const view = await mount()
    expect(view.background.style.cssText).not.toContain('first.jpg')
    expect(view.background.classList.contains('change')).toBe(false)
    expect(view.events.start).not.toHaveBeenCalled()
    await view.finish('first.jpg')
    expect(view.background.style.cssText).toContain('first.jpg')
    expect(view.background.classList.contains('change')).toBe(false)
    expect(view.events.colors).not.toHaveBeenCalled()
    expect(view.events.end).not.toHaveBeenCalled()
    expect(view.events.applied).toHaveBeenCalledOnce()
    expect(view.events.ready).toHaveBeenCalledOnce()
  })

  it('失败保留上一画面并将稳定地址报告给宿主，结束切换动画', async () => {
    const view = await mount()
    await view.finish('first.jpg')
    view.props.source = 'broken.jpg'
    await flush()
    await view.finish('broken.jpg', 'error')
    expect(view.background.style.cssText).toContain('first.jpg')
    expect(view.events.failure).toHaveBeenCalledWith(
      expect.objectContaining({
        wallpaper: { src: 'broken.jpg', type: 1, thumb: '' },
        previous: { src: 'first.jpg', type: 1, thumb: '' },
        local: false,
      }),
    )
    expect(view.background.classList.contains('change')).toBe(false)
    expect(view.events.end).toHaveBeenCalledOnce()
  })

  it('后请求成功后，先请求失败不得恢复旧快照或覆盖颜色', async () => {
    const view = await mount()
    const oldMedia = view.probe('first.jpg')!
    view.props.source = 'new.jpg'
    await flush()
    await view.finish('new.jpg')
    oldMedia.dispatchEvent(new Event('error'))
    await flush()
    expect(view.events.failure).not.toHaveBeenCalled()
    expect(view.background.style.cssText).toContain('new.jpg')
    expect(view.events.colors).toHaveBeenCalledOnce()
  })

  it('纯色不下载；只改遮罩模糊不重新触发媒体切换', async () => {
    const view = await mount('linear-gradient(red, blue)', 3)
    expect(view.background.style.cssText).toBe('background:linear-gradient(red, blue)')
    expect(view.events.colors).not.toHaveBeenCalled()
    const changes = view.events.colors.mock.calls.length
    view.props.blur = 12
    view.props.mask = 0.4
    await flush()
    expect(view.events.colors).toHaveBeenCalledTimes(changes)
    expect(view.body.children[0]!.style.setProperty).toHaveBeenCalledWith('--wall-blur', '12px')
    view.props.source = 'black'
    await flush()
    expect(view.events.colors).toHaveBeenLastCalledWith({ bg: '0,0,0', text: '#fff' })
    expect(view.events.start).not.toHaveBeenCalled()
    expect(view.events.end).not.toHaveBeenCalled()
  })

  it('本机读取失败只上报失败，不渲染空地址或清空已有背景', async () => {
    const view = await mount('red', 3)
    view.props.source = 'opfs:missing/item'
    view.props.type = 2
    await flush()
    expect(view.background.style.cssText).toBe('background:red')
    expect(view.events.failure).toHaveBeenCalledWith(expect.objectContaining({ local: true, previous: { src: 'red', type: 3, thumb: '' } }))
  })

  it('视频以首帧为准、不将视频自身当封面；隐藏暂停，卸载后迟到加载无副作用', async () => {
    const view = await mount('video.mp4', 2, 'video.mp4')
    await view.finish('video.mp4', 'loadeddata')
    const video = view.background.querySelector('video')!
    expect(video.poster).toBe('')
    expect(view.events.colors).not.toHaveBeenCalled()
    view.doc.hidden = true
    view.doc.dispatchEvent(new Event('visibilitychange'))
    expect(video.pause).toHaveBeenCalled()
    view.props.source = 'late.mp4'
    await flush()
    const pending = view.probe('late.mp4')!
    view.dispose()
    pending.dispatchEvent(new Event('loadeddata'))
    await flush()
    expect(view.events.applied).toHaveBeenCalledTimes(1)
    expect(view.body.children).toHaveLength(0)
    expect(video.src).toBe('')
    expect(pending.src).toBe('')
    expect(pending.load).toHaveBeenCalledOnce()
  })

  it('视频探测超时释放节点并结束切换，随后迟到首帧不能应用', async () => {
    vi.useFakeTimers()
    const view = await mount('slow.mp4', 2)
    const probe = view.probe('slow.mp4')!
    await vi.advanceTimersByTimeAsync(30000)
    expect(view.events.failure).toHaveBeenCalledOnce()
    expect(view.events.end).not.toHaveBeenCalled()
    expect(probe.src).toBe('')
    expect(probe.load).toHaveBeenCalledOnce()
    probe.dispatchEvent(new Event('loadeddata'))
    await flush()
    expect(view.events.applied).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('本机文件迟到解析不能触发旧媒体下载或覆盖新纯色', async () => {
    let resolved!: (value: { src: string; thumb: string }) => void
    vi.mocked(resolvePickerWallpaper).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolved = resolve
        }),
    )
    const view = await mount('opfs:pending/item', 2)
    view.props.source = 'blue'
    view.props.type = 3
    await flush()
    resolved({ src: 'blob:late-video', thumb: 'blob:late-poster' })
    await flush()
    expect(view.probe('blob:late-video')).toBeUndefined()
    expect(view.background.style.cssText).toBe('background:blue')
    expect(view.events.applied).toHaveBeenCalledOnce()
    expect(view.events.failure).not.toHaveBeenCalled()
  })

  it('视频切成图片时停播释放旧媒体，并发布原版 window 事件', async () => {
    const ready = vi.fn(),
      start = vi.fn(),
      end = vi.fn()
    const view = await mount('video.mp4', 2, 'poster.jpg')
    window.addEventListener('xtab-wallpaper-ready', ready)
    window.addEventListener('switch-wallpaper-start', start)
    window.addEventListener('switch-wallpaper-end', end)
    await view.finish('video.mp4', 'loadeddata')
    const video = view.background.querySelector('video')!
    expect(video.poster).toBe('poster.jpg')
    expect(view.events.colors).not.toHaveBeenCalled()
    view.props.source = 'next.jpg'
    view.props.type = 1
    await flush()
    expect(view.background.classList.contains('change')).toBe(true)
    await view.finish('next.jpg')
    expect(view.events.colors).toHaveBeenLastCalledWith({ bg: '34,34,34', text: '#fff' })
    expect(video.pause).toHaveBeenCalled()
    expect(video.src).toBe('')
    expect(video.load).toHaveBeenCalledOnce()
    expect(view.background.querySelector('video')).toBeNull()
    expect(start).toHaveBeenCalledOnce()
    expect(end).toHaveBeenCalledOnce()
    expect(ready).not.toHaveBeenCalled()
    expect(view.events.ready).toHaveBeenCalledOnce()
  })

  it('首次 OPFS 成功解析后更新配色与成功记录，但不发布切换动画事件', async () => {
    vi.mocked(resolvePickerWallpaper).mockResolvedValueOnce({ src: 'blob:local-video', thumb: 'blob:poster' })
    const view = await mount('opfs:existing/item', 2, 'opfs:existing/item/poster')
    expect(view.background.classList.contains('change')).toBe(false)
    await view.finish('blob:local-video', 'loadeddata')
    expect(view.events.colors).toHaveBeenLastCalledWith({ bg: '34,34,34', text: '#fff' })
    expect(view.events.applied).toHaveBeenLastCalledWith({ src: 'opfs:existing/item', type: 2, thumb: 'opfs:existing/item/poster' })
    expect(view.events.start).not.toHaveBeenCalled()
    expect(view.events.end).not.toHaveBeenCalled()
  })
})
