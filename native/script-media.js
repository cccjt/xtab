// 宿主媒体层：在非沙箱宿主页面替脚本组件播放 HLS/MP4。
// 组件仍运行在不透明来源沙箱中，只通过受控 RPC 提交地址、显示矩形和播放控制。
const MEDIA_LIMIT = 4
const MEDIA_EVENTS = ['loadedmetadata', 'play', 'playing', 'pause', 'ended', 'waiting', 'canplay', 'volumechange', 'timeupdate', 'durationchange', 'seeking', 'seeked', 'ratechange']
let hlsPromise = null
let pictureSerial = 0
const DEFAULT_PICTURE = Object.freeze({ fit: 'contain', brightness: 1, contrast: 1, saturation: 1, temperature: 0 })

/** 按需加载随扩展打包的 hls.js，只在第一次播放 HLS 时注入脚本。 */
function loadHls() {
  if (globalThis.Hls) return Promise.resolve(globalThis.Hls)
  if (hlsPromise) return hlsPromise
  hlsPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = new URL('vendor/hls.light.min.js', document.baseURI).href
    script.async = true
    script.onload = () => {
      const Hls = globalThis.Hls
      if (Hls) resolve(Hls)
      else reject(Error('HLS 播放器加载失败'))
    }
    script.onerror = () => reject(Error('HLS 播放器加载失败'))
    document.head.appendChild(script)
  }).catch((error) => {
    hlsPromise = null
    throw error
  })
  return hlsPromise
}

function mediaUrl(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || text.length > 2048) throw Error('媒体地址无效')
  let url
  try {
    url = new URL(text)
  } catch {
    throw Error('媒体地址无效')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw Error('媒体地址只支持 HTTP/HTTPS')
  return url.href
}

function mediaRect(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('媒体位置无效')
  const rect = {}
  for (const key of ['x', 'y', 'width', 'height']) {
    const number = value[key]
    if (typeof number !== 'number' || !Number.isFinite(number)) throw Error('媒体位置无效')
    rect[key] = number
  }
  if (rect.width <= 0 || rect.height <= 0 || rect.width > 20000 || rect.height > 20000) throw Error('媒体尺寸无效')
  if (Math.abs(rect.x) > 100000 || Math.abs(rect.y) > 100000) throw Error('媒体位置无效')
  return rect
}

function mediaTitle(value) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string' || value.length > 120 || /[\u0000-\u001f\u007f]/.test(value)) throw Error('媒体标题无效')
  return value.trim()
}

function mediaRadius(value) {
  if (value === undefined || value === null) return 0
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 64) throw Error('媒体圆角无效')
  return value
}

function mediaVolume(value) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) throw Error('音量必须在 0 到 1 之间')
  return value
}

function mediaPauseIndicator(value) {
  if (value === undefined) return false
  if (typeof value !== 'boolean') throw Error('暂停指示参数必须为布尔值')
  return value
}

function mediaPicture(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('画面设置必须为普通 JSON 对象')
  const proto = Object.getPrototypeOf(value)
  if (proto !== null && (Object.getPrototypeOf(proto) !== null || proto.constructor?.name !== 'Object')) throw Error('画面设置必须为普通 JSON 对象')
  const patch = {}
  for (const key of Reflect.ownKeys(value)) {
    if (!Object.hasOwn(DEFAULT_PICTURE, key)) throw Error('画面设置字段无效')
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!Object.hasOwn(descriptor, 'value')) throw Error('画面设置必须为普通 JSON 对象')
    const item = descriptor.value
    if (key === 'fit') {
      if (!['contain', 'cover', 'fill'].includes(item)) throw Error('画面填充模式无效')
    } else if (typeof item !== 'number' || !Number.isFinite(item) || item < (key === 'temperature' ? -1 : 0) || item > (key === 'temperature' ? 1 : 2)) throw Error('画面设置数值超出范围')
    patch[key] = item
  }
  return patch
}

function mediaType(value) {
  if (value === undefined || value === null || value === '') return 'auto'
  if (!['auto', 'hls', 'video'].includes(value)) throw Error('媒体类型无效')
  return value
}

function resolvedType(url, type) {
  if (type === 'hls' || type === 'video') return type
  return /\.m3u8(?:[?#]|$)/i.test(url) ? 'hls' : 'video'
}

function videoErrorInfo(error) {
  const code = Number(error?.code || 0)
  const fallback = { 1: '播放被中止', 2: '网络错误', 3: '视频解码失败', 4: '视频格式不支持或地址不可用' }[code] || '播放失败'
  return { code, message: String(error?.message || fallback) }
}

function snapshot(player) {
  const video = player.video
  return {
    paused: video.paused,
    currentTime: Number.isFinite(video.currentTime) ? video.currentTime : 0,
    duration: Number.isFinite(video.duration) ? video.duration : 0,
    muted: video.muted,
    volume: video.volume,
    playbackRate: video.playbackRate,
    readyState: video.readyState,
    ended: video.ended,
    visible: player.visible,
    picture: { ...player.picture },
  }
}

/**
 * 每个脚本宿主（卡片/详情/独立页）各持有一个媒体控制器。
 * getFrame 返回当前沙箱 iframe；overlay 覆盖在 iframe 同坐标区域，组件矩形可直接映射。
 */
export function createScriptMedia({ getFrame, notify } = {}) {
  const players = new Map()
  let overlay = null
  let observer = null
  let observed = []
  let syncFrame = null
  let serial = 0

  const emit = (player, event, data) => {
    if (player.destroyed) return
    try {
      notify?.(player.id, event, data)
    } catch {
      /* 宿主通知失败不影响媒体播放 */
    }
  }

  function syncNow() {
    const frame = getFrame?.()
    const container = frame?.parentElement
    if (!frame || !container || !overlay) return
    if (overlay.parentElement !== container) container.appendChild(overlay)
    if (observed[0] !== frame || observed[1] !== container) {
      observer?.disconnect()
      observed = [frame, container]
      if (typeof ResizeObserver === 'function') {
        observer ||= new ResizeObserver(scheduleSync)
        observer.observe(frame)
        observer.observe(container)
      }
    }
    const frameRect = frame.getBoundingClientRect()
    const containerRect = container.getBoundingClientRect()
    overlay.style.left = frameRect.left - containerRect.left - (container.clientLeft || 0) + (container.scrollLeft || 0) + 'px'
    overlay.style.top = frameRect.top - containerRect.top - (container.clientTop || 0) + (container.scrollTop || 0) + 'px'
    overlay.style.width = frameRect.width + 'px'
    overlay.style.height = frameRect.height + 'px'
    overlay.style.display = frameRect.width > 0 && frameRect.height > 0 ? 'block' : 'none'
  }

  function scheduleSync() {
    if (!overlay || syncFrame != null) return
    const run = () => {
      syncFrame = null
      syncNow()
    }
    if (typeof requestAnimationFrame === 'function') syncFrame = requestAnimationFrame(run)
    else syncFrame = setTimeout(run, 0)
  }

  function ensureOverlay() {
    if (overlay && overlay.isConnected) return overlay
    const frame = getFrame?.()
    const container = frame?.parentElement
    if (!frame || !container) throw Error('媒体播放层不可用')
    if (!overlay) {
      overlay = document.createElement('div')
      overlay.className = 'xtab-script-media-layer'
      overlay.dataset.xtabMediaLayer = ''
      overlay.style.cssText = 'position:absolute;overflow:hidden;pointer-events:none;z-index:5;'
    }
    container.appendChild(overlay)
    syncNow()
    return overlay
  }

  function applyRect(player, rect) {
    player.rect = rect
    for (const element of [player.video, player.indicator]) {
      const style = element.style
      style.left = rect.x + 'px'
      style.top = rect.y + 'px'
      style.width = rect.width + 'px'
      style.height = rect.height + 'px'
    }
    const size = Math.min(72, rect.width * 0.22, rect.height * 0.32)
    player.indicator.style.backgroundSize = size + 'px ' + size + 'px'
    applyOverlays(player)
  }

  function applyIndicator(player) {
    const video = player.video
    player.indicator.style.display = player.options.pauseIndicator && player.visible && !player.destroyed && !player.awaitingFrame && !player.error && video.paused && video.readyState >= 2 && !video.ended ? 'block' : 'none'
  }

  /** 浮层仍由沙箱绘制；只裁去媒体层被遮挡的像素，保持视频布局与播放状态。 */
  function applyOverlays(player) {
    const rect = player.rect
    let parts = [{ x: 0, y: 0, width: rect.width, height: rect.height }]
    for (const overlayRect of player.overlayRects) {
      const cut = { x: overlayRect.x - rect.x, y: overlayRect.y - rect.y, width: overlayRect.width, height: overlayRect.height }
      parts = parts.flatMap((part) => {
        const left = Math.max(part.x, cut.x), top = Math.max(part.y, cut.y)
        const right = Math.min(part.x + part.width, cut.x + cut.width), bottom = Math.min(part.y + part.height, cut.y + cut.height)
        if (left >= right || top >= bottom) return [part]
        // 四个互不重叠的剩余矩形，避免重叠浮层产生偶奇规则穿孔。
        return [
          { x: part.x, y: part.y, width: part.width, height: top - part.y },
          { x: part.x, y: bottom, width: part.width, height: part.y + part.height - bottom },
          { x: part.x, y: top, width: left - part.x, height: bottom - top },
          { x: right, y: top, width: part.x + part.width - right, height: bottom - top },
        ].filter((p) => p.width > 0 && p.height > 0)
      })
    }
    const complete = parts.length === 1 && parts[0].width === rect.width && parts[0].height === rect.height
    player.video.style.clipPath = complete ? '' : parts.length ? 'path("' + parts.map((p) => `M${p.x} ${p.y}H${p.x + p.width}V${p.y + p.height}H${p.x}Z`).join('') + '")' : 'inset(50%)'
    player.indicator.style.clipPath = player.video.style.clipPath
  }

  function applyPointer(player) {
    player.video.style.pointerEvents = player.visible && player.interactive ? 'auto' : 'none'
  }

  function applyPicture(player, patch) {
    const next = { ...(player.picture || DEFAULT_PICTURE), ...patch }
    const filters = []
    for (const [key, css] of [['brightness', 'brightness'], ['contrast', 'contrast'], ['saturation', 'saturate']]) {
      if (next[key] !== 1) filters.push(css + '(' + next[key] + ')')
    }
    if (next.temperature !== 0) {
      if (!player.pictureFilter) {
        // 色温只调整红/蓝通道增益。节点和属性均由宿主创建，不接收组件 HTML 或滤镜字符串。
        const ns = 'http://www.w3.org/2000/svg'
        const svg = document.createElementNS(ns, 'svg')
        svg.setAttribute('width', '0'); svg.setAttribute('height', '0')
        svg.setAttribute('aria-hidden', 'true')
        svg.style.cssText = 'position:absolute;pointer-events:none;'
        const defs = document.createElementNS(ns, 'defs')
        const filter = document.createElementNS(ns, 'filter')
        const id = 'xtab-media-temperature-' + ++pictureSerial
        filter.setAttribute('id', id)
        filter.setAttribute('x', '0%'); filter.setAttribute('y', '0%')
        filter.setAttribute('width', '100%'); filter.setAttribute('height', '100%')
        filter.setAttribute('color-interpolation-filters', 'sRGB')
        const matrix = document.createElementNS(ns, 'feColorMatrix')
        matrix.setAttribute('type', 'matrix')
        filter.appendChild(matrix); defs.appendChild(filter); svg.appendChild(defs)
        overlay.appendChild(svg)
        player.pictureFilter = { id, svg, matrix }
      }
      const red = 1 + 0.15 * next.temperature, blue = 1 - 0.15 * next.temperature
      player.pictureFilter.matrix.setAttribute('values', `${red} 0 0 0 0 0 1 0 0 0 0 0 ${blue} 0 0 0 0 0 1 0`)
      filters.push('url("#' + player.pictureFilter.id + '")')
    } else if (player.pictureFilter) {
      player.pictureFilter.svg.remove()
      player.pictureFilter = null
    }
    player.picture = next
    player.video.style.objectFit = next.fit
    player.video.style.filter = filters.join(' ')
  }

  function applyOptions(player, options) {
    const video = player.video
    const previous = player.options || {}
    const next = { ...previous }
    for (const key of ['type', 'title', 'radius']) if (options[key] !== undefined) next[key] = options[key]
    for (const key of ['controls', 'autoplay', 'muted', 'loop']) if (options[key] !== undefined) next[key] = !!options[key]
    if (options.pauseIndicator !== undefined) next.pauseIndicator = mediaPauseIndicator(options.pauseIndicator)
    const volume = mediaVolume(options.volume)
    if (volume !== undefined) next.volume = volume
    if (next.type === undefined) next.type = 'auto'
    if (next.controls === undefined) next.controls = true
    if (next.autoplay === undefined) next.autoplay = false
    if (next.muted === undefined) next.muted = false
    if (next.loop === undefined) next.loop = false
    if (next.title === undefined) next.title = ''
    if (next.radius === undefined) next.radius = 0
    player.options = next
    video.controls = next.controls
    video.loop = next.loop
    video.muted = next.muted
    if (next.volume !== undefined) video.volume = next.volume
    video.setAttribute('aria-label', next.title || '媒体播放器')
    video.style.borderRadius = next.radius ? next.radius + 'px' : ''
    player.indicator.style.borderRadius = video.style.borderRadius
    if (options.picture !== undefined || !player.picture) applyPicture(player, options.picture || {})
    applyIndicator(player)
  }

  function destroyPlayback(player) {
    player.awaitingFrame = true
    applyIndicator(player)
    if (player.hls) {
      try {
        player.hls.destroy()
      } catch {
        /* HLS 已销毁 */
      }
      player.hls = null
    }
    player.suppressError = true
    try {
      player.video.pause()
    } catch {
      /* 忽略暂停失败 */
    }
    player.video.removeAttribute('src')
    try {
      player.video.load()
    } catch {
      /* 忽略清理失败 */
    }
  }

  async function loadMedia(player, url, type, options) {
    // 每次切源独立编号，异步库加载和旧 HLS 回调不能覆盖后来的播放请求。
    const generation = player.loadGeneration = (player.loadGeneration || 0) + 1
    const current = () => !player.destroyed && player.loadGeneration === generation
    destroyPlayback(player)
    player.url = url
    player.type = type
    player.error = null
    const supported = resolvedType(url, type)
    if (supported === 'hls') {
      player.suppressError = false
      const Hls = await loadHls()
      if (!current()) return
      if (Hls && Hls.isSupported()) {
        const hls = new Hls({ enableWorker: false })
        player.hls = hls
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!current()) return
          if (player.options.autoplay) player.video.play().catch(() => {})
        })
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!current() || !data || !data.fatal) return
          const detail = String(data.details || data.type || '')
          const message = /manifest/i.test(detail) ? '线路不可用（' + detail + '）' : 'HLS 播放失败（' + detail + '）'
          player.error = { code: detail || 'hls', message }
          applyIndicator(player)
          emit(player, 'error', player.error)
        })
        hls.loadSource(url)
        hls.attachMedia(player.video)
      } else if (player.video.canPlayType('application/vnd.apple.mpegurl')) {
        player.video.src = url
        if (player.options.autoplay) player.video.play().catch(() => {})
      } else {
        throw Error('当前浏览器不支持 HLS 播放')
      }
      return
    }
    player.video.src = url
    player.suppressError = false
    if (player.options.autoplay) player.video.play().catch(() => {})
    void options
  }

  function closePlayer(id) {
    const player = players.get(id)
    if (!player) return
    player.destroyed = true
    destroyPlayback(player)
    player.video.remove()
    player.indicator.remove()
    player.pictureFilter?.svg.remove()
    player.pictureFilter = null
    players.delete(id)
  }

  function handleAction(params = {}) {
    const action = String(params.action || '')
    if (action === 'create') {
      if (players.size >= MEDIA_LIMIT) throw Error('同时播放的媒体最多 ' + MEDIA_LIMIT + ' 个')
      const url = mediaUrl(params.url)
      const rect = mediaRect(params.rect)
      const options = {
        type: mediaType(params.type),
        title: mediaTitle(params.title),
        radius: mediaRadius(params.radius),
        controls: params.controls !== false,
        autoplay: params.autoplay === true,
        muted: params.muted === true,
        loop: params.loop === true,
        volume: mediaVolume(params.volume),
        pauseIndicator: mediaPauseIndicator(params.pauseIndicator),
        picture: params.picture === undefined ? {} : mediaPicture(params.picture),
      }
      ensureOverlay()
      const id = 'm' + ++serial
      const video = document.createElement('video')
      video.playsInline = true
      video.preload = 'metadata'
      video.setAttribute('playsinline', '')
      video.style.cssText =
        'position:absolute;display:block;pointer-events:auto;background:#000;object-fit:contain;outline:none;'
      const indicator = document.createElement('div')
      indicator.dataset.xtabMediaPause = ''
      indicator.setAttribute('aria-hidden', 'true')
      Object.assign(indicator.style, {
        position: 'absolute', display: 'none', pointerEvents: 'none', backgroundColor: 'transparent', opacity: '0.4',
        backgroundImage: 'linear-gradient(to right,transparent 15%,white 15%,white 38%,transparent 38%,transparent 62%,white 62%,white 85%,transparent 85%)',
        backgroundPosition: 'center', backgroundRepeat: 'no-repeat',
      })
      const player = { id, video, indicator, hls: null, url: '', type: '', visible: true, interactive: true, destroyed: false, awaitingFrame: true, error: null, options: {}, overlayRects: [] }
      applyOptions(player, options)
      applyRect(player, rect)
      video.addEventListener('error', () => {
        if (player.suppressError || player.destroyed) return
        player.error = videoErrorInfo(video.error)
        applyIndicator(player)
        emit(player, 'error', player.error)
      })
      for (const event of [...MEDIA_EVENTS, 'loadeddata', 'emptied'])
        video.addEventListener(event, () => {
          if (player.destroyed) return
          if (event === 'emptied') player.awaitingFrame = true
          else if (['loadeddata', 'canplay', 'playing', 'timeupdate'].includes(event) && video.readyState >= 2) player.awaitingFrame = false
          applyIndicator(player)
          if (MEDIA_EVENTS.includes(event)) emit(player, event, snapshot(player))
        })
      overlay.appendChild(video)
      overlay.appendChild(indicator)
      players.set(id, player)
      syncNow()
      try {
        const task = loadMedia(player, url, options.type, options)
        if (task && typeof task.then === 'function') {
          return task.then(() => ({ id }), (error) => {
            closePlayer(id)
            throw error
          })
        }
      } catch (error) {
        closePlayer(id)
        throw error
      }
      return { id }
    }
    const mediaId = String(params.mediaId || '')
    const player = players.get(mediaId)
    if (!player) throw Error('媒体不存在或已关闭')
    if (action === 'rect') {
      applyRect(player, mediaRect(params.rect))
      return undefined
    }
    if (action === 'overlays') {
      if (!Array.isArray(params.rects) || params.rects.length > 8) throw Error('媒体浮层矩形最多 8 个')
      player.overlayRects = params.rects.map(mediaRect)
      applyOverlays(player)
      return undefined
    }
    if (action === 'visible') {
      player.visible = params.visible === true
      player.video.style.visibility = player.visible ? 'visible' : 'hidden'
      applyPointer(player)
      applyIndicator(player)
      return undefined
    }
    if (action === 'interactive') {
      if (typeof params.interactive !== 'boolean') throw Error('交互参数无效')
      player.interactive = params.interactive
      applyPointer(player)
      return undefined
    }
    if (action === 'play') {
      const task = player.video.play()
      return task && typeof task.then === 'function' ? task.then(() => undefined) : undefined
    }
    if (action === 'pause') {
      player.video.pause()
      return undefined
    }
    if (action === 'seek') {
      const seconds = Number(params.seconds)
      if (!Number.isFinite(seconds) || seconds < 0) throw Error('播放位置无效')
      try {
        player.video.currentTime = seconds
      } catch (error) {
        throw Error('当前无法跳转：' + String(error?.message || error))
      }
      return undefined
    }
    if (action === 'muted') {
      player.video.muted = params.muted === true
      return undefined
    }
    if (action === 'volume') {
      const volume = mediaVolume(params.volume)
      if (volume === undefined) throw Error('音量必须在 0 到 1 之间')
      player.video.volume = volume
      return undefined
    }
    if (action === 'rate') {
      const rate = params.playbackRate
      if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0.25 || rate > 4) throw Error('播放倍速必须在 0.25 到 4 之间')
      player.video.playbackRate = rate
      return undefined
    }
    if (action === 'picture') {
      applyPicture(player, mediaPicture(params.picture))
      return undefined
    }
    if (action === 'load') {
      const url = mediaUrl(params.url)
      const patch = {}
      if (params.type !== undefined) patch.type = mediaType(params.type)
      if (params.title !== undefined) patch.title = mediaTitle(params.title)
      if (params.radius !== undefined) patch.radius = mediaRadius(params.radius)
      for (const key of ['controls', 'autoplay', 'muted', 'loop']) if (params[key] !== undefined) patch[key] = params[key]
      if (params.volume !== undefined) patch.volume = mediaVolume(params.volume)
      if (params.pauseIndicator !== undefined) patch.pauseIndicator = mediaPauseIndicator(params.pauseIndicator)
      if (params.picture !== undefined) patch.picture = mediaPicture(params.picture)
      applyOptions(player, patch)
      const task = loadMedia(player, url, player.options.type, player.options)
      if (task && typeof task.then === 'function') return task.then(() => undefined)
      return undefined
    }
    if (action === 'state') return { ...snapshot(player), error: player.error }
    if (action === 'close') {
      closePlayer(mediaId)
      return undefined
    }
    throw Error('不支持的媒体操作')
  }

  const onResize = () => scheduleSync()
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onResize, true)
  }

  return {
    handle: handleAction,
    sync: scheduleSync,
    destroy() {
      for (const id of [...players.keys()]) closePlayer(id)
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', onResize)
        window.removeEventListener('scroll', onResize, true)
      }
      observer?.disconnect()
      observer = null
      observed = []
      if (syncFrame != null) {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(syncFrame)
        else clearTimeout(syncFrame)
        syncFrame = null
      }
      overlay?.remove()
      overlay = null
    },
  }
}
