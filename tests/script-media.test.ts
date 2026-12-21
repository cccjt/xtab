import { afterEach, expect, it, vi } from 'vitest'
import { createScriptMedia } from '../native/script-media.js'

// 媒体 DOM 与 HLS 下载是浏览器边界；保留实际控制器的加载、切换和销毁流程。
function mediaBrowser(notify?: (id: string, event: string, data: any) => void) {
  const scripts: any[] = [],
    videos: any[] = [], elements: any[] = []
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
        tagName: tag,
        attributes: {},
        style: {},
        dataset: {},
        paused: true,
        volume: 1,
        playbackRate: 1,
        listeners: new Map(),
        setAttribute(name: string, value: unknown) { this.attributes[name] = String(value) },
        removeAttribute(name: string) {
          delete this[name]
        },
        addEventListener(name: string, callback: Function) { this.listeners.set(name, callback) },
        appendChild() {},
        remove: vi.fn(),
        pause() {},
        load() {},
        play: vi.fn(async () => {}),
        canPlayType: () => '',
      }
      if (tag === 'video') videos.push(el)
      elements.push(el)
      return el
    },
    createElementNS(_namespace: string, tag: string): any { return this.createElement(tag) },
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
  const media = createScriptMedia({ getFrame: () => ({ parentElement: container, getBoundingClientRect: bounds }) as HTMLIFrameElement, notify })
  return {
    media,
    videos,
    elements,
    instances,
    finishHls() {
      vi.stubGlobal('Hls', Hls)
      scripts.at(-1).onload()
    },
  }
}

afterEach(() => vi.unstubAllGlobals())

it('画面设置按字段更新、严格校验并隔离色温滤镜，默认画面不增加滤镜', async () => {
  const b = mediaBrowser()
  const create = (picture?: unknown) => b.media.handle({ action: 'create', url: 'https://example.com/a.mp4', rect: { x: 10, y: 20, width: 320, height: 180 }, picture })
  try {
    const { id } = await create() as { id: string }
    const video = b.videos[0]
    const get = () => (b.media.handle({ action: 'state', mediaId: id }) as any).picture
    expect(get()).toEqual({ fit: 'contain', brightness: 1, contrast: 1, saturation: 1, temperature: 0 })
    expect(video.style.filter).toBe('')
    expect(b.elements.some(el => el.tagName === 'svg')).toBe(false)
    await b.media.handle({ action: 'picture', mediaId: id, picture: { fit: 'cover', brightness: 1.2, contrast: 0.8, saturation: 0.5, temperature: 1 } })
    expect(video.style.objectFit).toBe('cover')
    expect(video.style.filter).toContain('brightness(1.2) contrast(0.8) saturate(0.5)')
    const filter = b.elements.find(el => el.tagName === 'filter')
    const matrix = b.elements.find(el => el.tagName === 'feColorMatrix')
    expect(video.style.filter).toContain(`url("#${filter.attributes.id}")`)
    expect(matrix.attributes.values.split(' ').map(Number)).toEqual([1.15, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0.85, 0, 0, 0, 0, 0, 1, 0])
    expect(filter.attributes['color-interpolation-filters']).toBe('sRGB')
    const previous = get()
    for (const picture of [null, [], { fit: 'stretch' }, { brightness: -0.1 }, { contrast: 2.1 }, { saturation: NaN }, { temperature: Infinity }, { temperature: -1.01 }, { contrast: '1' }, { aspect: '16:9' }, { brightness: 1.5, unknown: 1 }]) {
      expect(() => b.media.handle({ action: 'picture', mediaId: id, picture })).toThrow('画面')
      expect(get()).toEqual(previous)
    }
    expect(() => create({ temperature: 2 })).toThrow('画面')
    const oldSource = video.src
    expect(() => b.media.handle({ action: 'load', mediaId: id, url: 'https://example.com/rejected.mp4', picture: { temperature: 2 } })).toThrow('画面')
    expect(video.src).toBe(oldSource)
    const getter = vi.fn(() => 1)
    for (const picture of [new Date(), Object.create({ brightness: 1 }), Object.defineProperty({}, 'brightness', { get: getter }), { [Symbol('brightness')]: 1 }]) expect(() => b.media.handle({ action: 'picture', mediaId: id, picture })).toThrow('画面')
    expect(getter).not.toHaveBeenCalled()
    const snapshot = get(); snapshot.brightness = 2
    expect(get().brightness).toBe(1.2)
    await b.media.handle({ action: 'load', mediaId: id, url: 'https://example.com/b.mp4', picture: { temperature: -1 } })
    expect(get()).toEqual({ ...previous, temperature: -1 })
    expect(matrix.attributes.values.split(' ').map(Number)[0]).toBe(0.85)
    expect(matrix.attributes.values.split(' ').map(Number)[12]).toBe(1.15)
    await create({ temperature: 0.5, fit: 'fill' })
    const filterIds = b.elements.filter(el => el.tagName === 'filter').map(el => el.attributes.id)
    expect(new Set(filterIds).size).toBe(2)
    await b.media.handle({ action: 'overlays', mediaId: id, rects: [{ x: 10, y: 20, width: 160, height: 180 }] })
    const clip = video.style.clipPath
    await b.media.handle({ action: 'picture', mediaId: id, picture: { brightness: 1, contrast: 1, saturation: 1, temperature: 0 } })
    expect(video.style.filter).toBe('')
    expect(video.style.clipPath).toBe(clip)
    expect(b.elements.find(el => el.dataset.xtabMediaPause !== undefined).style.filter).toBeUndefined()
    expect(b.elements.find(el => el.tagName === 'svg').remove).toHaveBeenCalledOnce()
    await b.media.handle({ action: 'picture', mediaId: id, picture: { temperature: 1 } })
    const activeSvg = b.elements.filter(el => el.tagName === 'svg').at(-1)
    await b.media.handle({ action: 'close', mediaId: id })
    expect(activeSvg.remove).toHaveBeenCalledOnce()
  } finally { b.media.destroy() }
})

it('暂停指示默认关闭，启用后仅在有画面的暂停状态显示并随媒体清理', async () => {
  const b = mediaBrowser()
  const create = (pauseIndicator?: unknown) => b.media.handle({ action: 'create', url: 'https://example.com/a.mp4', rect: { x: 10, y: 20, width: 320, height: 180 }, pauseIndicator })
  try {
    const { id } = await create() as { id: string }
    const video = b.videos[0]
    const indicator = b.elements.find(el => el.dataset.xtabMediaPause !== undefined)
    expect(indicator).toBeDefined()
    Object.assign(video, { paused: true, readyState: 2, ended: false })
    video.listeners.get('canplay')()
    expect(indicator.style.display).toBe('none')
    expect(() => create('true')).toThrow('暂停')
    await b.media.handle({ action: 'load', mediaId: id, url: 'https://example.com/b.mp4', pauseIndicator: true })
    expect(indicator.style.display).toBe('none')
    video.listeners.get('canplay')()
    expect(indicator.style.display).toBe('block')
    expect(indicator.style.pointerEvents).toBe('none')
    expect(indicator.style.backgroundColor).toBe('transparent')
    expect(indicator.style.opacity).toBe('0.4')
    for (const [event, patch] of [['play', { paused: false }], ['ended', { paused: true, ended: true }], ['waiting', { ended: false, readyState: 1 }]] as const) {
      Object.assign(video, patch); video.listeners.get(event)()
      expect(indicator.style.display).toBe('none')
    }
    Object.assign(video, { paused: true, ended: false, readyState: 2 }); video.listeners.get('pause')()
    expect(indicator.style.display).toBe('block')
    await b.media.handle({ action: 'visible', mediaId: id, visible: false })
    expect(indicator.style.display).toBe('none')
    await b.media.handle({ action: 'visible', mediaId: id, visible: true })
    expect(indicator.style.display).toBe('block')
    await b.media.handle({ action: 'rect', mediaId: id, rect: { x: 5, y: 6, width: 100, height: 50 } })
    expect([indicator.style.left, indicator.style.top, indicator.style.width, indicator.style.height]).toEqual(['5px', '6px', '100px', '50px'])
    expect(indicator.style.backgroundSize).toBe('16px 16px')
    await b.media.handle({ action: 'overlays', mediaId: id, rects: [{ x: 10, y: 10, width: 60, height: 40 }] })
    expect(indicator.style.clipPath).toBe(video.style.clipPath)
    expect(indicator.style.clipPath).not.toBe('')
    video.listeners.get('error')()
    expect(indicator.style.display).toBe('none')
    await b.media.handle({ action: 'close', mediaId: id })
    expect(indicator.remove).toHaveBeenCalledOnce()
  } finally { b.media.destroy() }
})

it('浮层遮挡只裁去覆盖像素，不缩放视频；交叠区域取并集并随矩形更新', async () => {
  const b = mediaBrowser()
  try {
    const { id } = await b.media.handle({ action: 'create', url: 'https://example.com/clip.mp4', rect: { x: 10, y: 20, width: 100, height: 100 } }) as { id: string }
    const rect = { x: 90, y: 100, width: 30, height: 30 }
    await b.media.handle({ action: 'overlays', mediaId: id, rects: [rect, rect, { x: 85, y: 95, width: 10, height: 10 }] })
    const style = b.videos[0].style
    expect([style.left, style.top, style.width, style.height]).toEqual(['10px', '20px', '100px', '100px'])
    // SVG 路径面积应等于画面减去遮挡并集，重复矩形不能重新露出被遮挡的视频。
    const area = (path: string) => [...path.matchAll(/M([\d.e+-]+) ([\d.e+-]+)H([\d.e+-]+)V([\d.e+-]+)H[\d.e+-]+Z/g)].reduce((sum, p) => sum + (Number(p[3]) - Number(p[1])) * (Number(p[4]) - Number(p[2])), 0)
    expect(area(style.clipPath)).toBe(9525)
    await b.media.handle({ action: 'rect', mediaId: id, rect: { x: 200, y: 200, width: 100, height: 100 } })
    expect(style.clipPath).toBe('')
    await b.media.handle({ action: 'overlays', mediaId: id, rects: [{ x: 190, y: 190, width: 200, height: 200 }] })
    expect(style.clipPath).toBe('inset(50%)')
    for (const rects of [null, Array(9).fill(rect), [{ ...rect, width: -1 }], [{ ...rect, x: Infinity }]]) expect(() => b.media.handle({ action: 'overlays', mediaId: id, rects })).toThrow()
    await b.media.handle({ action: 'overlays', mediaId: id, rects: [] })
    expect(style.clipPath).toBe('')
  } finally { b.media.destroy() }
})

it('自绘控制栏接收时间与倍速快照，宿主校验倍速范围', async () => {
  const notify = vi.fn(), b = mediaBrowser(notify)
  try {
    const { id } = await b.media.handle({ action: 'create', url: 'https://example.com/clip.mp4', rect: { x: 0, y: 0, width: 640, height: 260 }, controls: false }) as { id: string }
    expect(b.videos[0].controls).toBe(false)
    await b.media.handle({ action: 'rate', mediaId: id, playbackRate: 1.5 })
    expect(b.videos[0].playbackRate).toBe(1.5)
    for (const value of [0, 5, NaN, '2']) expect(() => b.media.handle({ action: 'rate', mediaId: id, playbackRate: value })).toThrow('倍速')
    Object.assign(b.videos[0], { currentTime: 12, duration: 60 })
    for (const event of ['timeupdate', 'durationchange', 'seeking', 'seeked', 'ratechange']) {
      expect(b.videos[0].listeners.has(event)).toBe(true)
      b.videos[0].listeners.get(event)()
      expect(notify).toHaveBeenLastCalledWith(id, event, expect.objectContaining({ currentTime: 12, duration: 60, playbackRate: 1.5 }))
    }
  } finally { b.media.destroy() }
})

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
