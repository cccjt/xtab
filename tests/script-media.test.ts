import { afterEach, expect, it, vi } from 'vitest'
import { createScriptMedia } from '../native/script-media.js'

// 媒体 DOM 与 HLS 下载是浏览器边界；保留实际控制器的加载、切换和销毁流程。
function mediaBrowser() {
  const scripts: any[] = [],
    videos: any[] = []
  const bounds = () => ({ left: 0, top: 0, width: 640, height: 360 })
  const container: any = {
    getBoundingClientRect: bounds,
    appendChild: (el: any) => {
      el.parentElement = container
      el.isConnected = true
    },
  }
  const document = {
    baseURI: 'https://example.com/newtab.html',
    head: { appendChild: (el: any) => scripts.push(el) },
    createElement: (tag: string) => {
      const el: any = {
        style: {},
        dataset: {},
        paused: true,
        volume: 1,
        setAttribute() {},
        removeAttribute(name: string) {
          delete this[name]
        },
        addEventListener() {},
        appendChild() {},
        remove() {},
        pause() {},
        load() {},
        play: vi.fn(async () => {}),
        canPlayType: () => '',
      }
      if (tag === 'video') videos.push(el)
      return el
    },
  }
  vi.stubGlobal('document', document)
  vi.stubGlobal('Hls', undefined)
  const instances: any[] = []
  class Hls {
    static isSupported = () => true
    static Events = { MANIFEST_PARSED: 'manifest', ERROR: 'error' }
    handlers: Record<string, Function> = {}
    source = ''
    destroyed = false
    constructor() {
      instances.push(this)
    }
    on(event: string, fn: Function) {
      this.handlers[event] = fn
    }
    loadSource(url: string) {
      this.source = url
    }
    attachMedia(video: any) {
      video.src = this.source
    }
    destroy() {
      this.destroyed = true
    }
  }
  const media = createScriptMedia({ getFrame: () => ({ parentElement: container, getBoundingClientRect: bounds }) as HTMLIFrameElement })
  return {
    media,
    videos,
    instances,
    finishHls() {
      vi.stubGlobal('Hls', Hls)
      scripts.at(-1).onload()
    },
  }
}

afterEach(() => vi.unstubAllGlobals())

it('快速从等待下载的 HLS 切到 MP4，旧请求不能覆盖新播放源', async () => {
  const b = mediaBrowser()
  try {
    const { id } = (await b.media.handle({
      action: 'create',
      url: 'https://example.com/start.mp4',
      rect: { x: 0, y: 0, width: 640, height: 360 },
    })) as { id: string }
    const old = b.media.handle({ action: 'load', mediaId: id, url: 'https://example.com/old.m3u8' })
    await b.media.handle({ action: 'load', mediaId: id, url: 'https://example.com/new.mp4' })
    b.finishHls()
    await old
    expect(b.videos[0].src).toBe('https://example.com/new.mp4')
    expect(b.instances.filter((player) => !player.destroyed)).toHaveLength(0)
  } finally {
    b.media.destroy()
  }
})
