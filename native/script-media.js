// 宿主媒体层：在非沙箱宿主页面替脚本组件播放 HLS/MP4。
// 组件仍运行在不透明来源沙箱中，只通过受控 RPC 提交地址、显示矩形和播放控制。
const MEDIA_LIMIT = 4
const MEDIA_EVENTS = ['loadedmetadata', 'play', 'playing', 'pause', 'ended', 'waiting', 'canplay', 'volumechange']
let hlsPromise = null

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
    readyState: video.readyState,
    ended: video.ended,
    visible: player.visible,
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
    const style = player.video.style
    style.left = rect.x + 'px'
    style.top = rect.y + 'px'
    style.width = rect.width + 'px'
    style.height = rect.height + 'px'
  }

  function applyPointer(player) {
    player.video.style.pointerEvents = player.visible && player.interactive ? 'auto' : 'none'
  }

  function applyOptions(player, options) {
    const video = player.video
    const previous = player.options || {}
    const next = { ...previous }
    for (const key of ['type', 'title', 'radius']) if (options[key] !== undefined) next[key] = options[key]
    for (const key of ['controls', 'autoplay', 'muted', 'loop']) if (options[key] !== undefined) next[key] = !!options[key]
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
  }

  function destroyPlayback(player) {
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
      }
      ensureOverlay()
      const id = 'm' + ++serial
      const video = document.createElement('video')
      video.playsInline = true
      video.preload = 'metadata'
      video.setAttribute('playsinline', '')
      video.style.cssText =
        'position:absolute;display:block;pointer-events:auto;background:#000;object-fit:contain;outline:none;'
      const player = { id, video, hls: null, url: '', type: '', visible: true, interactive: true, destroyed: false, error: null, options: {} }
      applyOptions(player, options)
      applyRect(player, rect)
      video.addEventListener('error', () => {
        if (player.suppressError || player.destroyed) return
        player.error = videoErrorInfo(video.error)
        emit(player, 'error', player.error)
      })
      for (const event of MEDIA_EVENTS)
        video.addEventListener(event, () => {
          if (!player.destroyed) emit(player, event, snapshot(player))
        })
      overlay.appendChild(video)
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
    if (action === 'visible') {
      player.visible = params.visible === true
      player.video.style.visibility = player.visible ? 'visible' : 'hidden'
      applyPointer(player)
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
    if (action === 'load') {
      const url = mediaUrl(params.url)
      const patch = {}
      if (params.type !== undefined) patch.type = mediaType(params.type)
      if (params.title !== undefined) patch.title = mediaTitle(params.title)
      if (params.radius !== undefined) patch.radius = mediaRadius(params.radius)
      for (const key of ['controls', 'autoplay', 'muted', 'loop']) if (params[key] !== undefined) patch[key] = params[key]
      if (params.volume !== undefined) patch.volume = mediaVolume(params.volume)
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
