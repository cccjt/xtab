<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { resolvePickerWallpaper } from './wallpaper-local'
import { isRemoteMedia } from '../media-assets'
import { officialPreviewId, resolveWallpaperPreview } from './wallpaper-preview'
import { assetPath } from './layout'
import { wallpaperStartup } from './wallpaper-startup'
import {
  preloadDesktopWallpaper,
  releaseWallpaperVideo,
  wallpaperColors,
  type RenderedWallpaper,
  type WallpaperColors,
  type WallpaperFailure,
  type WallpaperSwitchEnd,
} from './wallpaper-lifecycle'

const props = defineProps<{ source: string; type: number; thumb: string; blur: number; mask: number; owner?: string }>()
const emit = defineEmits<{
  colors: [colors: WallpaperColors]
  applied: [wallpaper: RenderedWallpaper]
  failure: [failure: WallpaperFailure]
  switchStart: [wallpaper: RenderedWallpaper]
  switchEnd: [event: WallpaperSwitchEnd]
  ready: []
}>()
let host: HTMLElement | undefined
let background: HTMLDivElement | undefined
let generation = 0
let pageActive = true
let videoCoverTimer: ReturnType<typeof setTimeout> | undefined
let pending: { controller: AbortController; wallpaper: RenderedWallpaper; switching: boolean } | undefined
let previous: RenderedWallpaper | null = null
let appliedMedia: RenderedWallpaper | undefined
let startupToken = ''
let refreshAfterPending = false
const warming = new Set<string>()
const warmingPending = new Set<string>()
let accessGeneration = 0
let warmed: { key: string; media: { src: string; thumb: string; type?: number } } | undefined

/** 本页补齐结果按账号和完整选择隔离，续期换签不会写回用户的壁纸配置。 */
function wallpaperKey(wallpaper: RenderedWallpaper, owner = props.owner) {
  return JSON.stringify([owner, wallpaper.src, wallpaper.thumb, wallpaper.type])
}

/** 解析实际显示地址，版本通知只比较本地结果，不先取消正在完成的首帧。 */
async function resolveWallpaper(wallpaper: RenderedWallpaper, cacheOnly = true, owner = props.owner) {
  const media = await (officialPreviewId(wallpaper.src)
    ? resolveWallpaperPreview(wallpaper, false, undefined, owner, cacheOnly)
    : resolvePickerWallpaper(wallpaper, owner, cacheOnly))
  // 续期可能改变内容键；优先磁盘，未命中时保留本次已完成的下载结果。
  return cacheOnly && !media.src && warmed?.key === wallpaperKey(wallpaper, owner) ? warmed.media : media
}

/** 缺失时后台补齐；渲染链只读缓存，旧账号或旧选图下载结束不能覆盖当前画面。 */
function warmWallpaper(wallpaper: RenderedWallpaper) {
  const owner = props.owner
  const key = wallpaperKey(wallpaper, owner)
  const access = accessGeneration
  if (warming.has(key)) return
  warming.add(key)
  warmingPending.add(key)
  void resolveWallpaper(wallpaper, false, owner)
    .then((media) => {
      if (
        host &&
        owner === props.owner &&
        wallpaper.src === props.source &&
        wallpaper.thumb === props.thumb &&
        wallpaper.type === props.type
      ) {
        warmed = { key, media }
        void renderWallpaper(true)
      }
    })
    .catch(() => {
      // 下载失败保留缓存/默认背景，重新联网后才允许再次补齐。
    })
    .finally(() => {
      warmingPending.delete(key)
      // 新凭证可能早于旧下载失败到达；待旧请求结束再补齐，不能丢失这次恢复机会。
      if (access !== accessGeneration) {
        warming.delete(key)
        if (host && key === wallpaperKey({ src: props.source, thumb: props.thumb, type: props.type })) void renderWallpaper(true)
      }
    })
}

/** 原版事件由自有窗口发布，同时以 Vue 事件通知宿主；组件不修改业务快照。 */
function endSwitch(wallpaper: RenderedWallpaper, status: WallpaperSwitchEnd['status']) {
  emit('switchEnd', { wallpaper, status })
  window.dispatchEvent(new Event('switch-wallpaper-end'))
}

/** 更换类型或卸载时停止旧视频，防止脱离 DOM 后继续播放。 */
function releaseVideo() {
  clearTimeout(videoCoverTimer)
  videoCoverTimer = undefined
  const video = background?.querySelector('video')
  if (!video) return
  releaseWallpaperVideo(video)
}

/** 仅已成功解码的媒体进入实际背景；沿用原版 nn 的 DOM 与样式。 */
function applyWallpaper(wallpaper: RenderedWallpaper, decodedVideo?: HTMLVideoElement) {
  if (!background) return
  const { src: source, thumb, type } = wallpaper
  if (type === 2) {
    if (!decodedVideo) return
    // 直接接管已解码首帧，旧画面保留到此刻，避免第二个播放器重复读取和解码。
    releaseVideo()
    // 首帧已就绪仍保留 0.6 秒视觉交接；过渡完成立即撤封面，避免长期保留解码图片。
    background.style.background = thumb && thumb !== source ? `url(${JSON.stringify(thumb)}) center / cover no-repeat` : 'none'
    const video = decodedVideo
    video.className = 'wallpaper-video'
    video.autoplay = true
    video.loop = true
    if (thumb && thumb !== source) video.poster = thumb
    else video.removeAttribute('poster')
    background.replaceChildren(video)
    background.classList.add('painted')
    wallpaperStartup()?.hide()
    videoCoverTimer = setTimeout(() => {
      videoCoverTimer = undefined
      if (background?.querySelector('video') !== video) return
      background.style.background = 'none'
      video.removeAttribute('poster')
    }, 680)
    visibilityChanged()
  } else {
    releaseVideo()
    background.replaceChildren()
    background.style.cssText = type === 3 ? `background:${source}` : `background-image:url(${JSON.stringify(source)})`
    background.classList.add('painted')
    wallpaperStartup()?.hide()
  }
}

/** OPFS 解析和预加载都受代次约束；失败保留上一张，只把恢复请求交给宿主。 */
async function renderWallpaper(onlyIfChanged = false) {
  if (!host || !background || !pageActive) return
  const wallpaper = { src: props.source, type: props.type, thumb: props.thumb }
  let prepared: { src: string; thumb: string; type?: number } | undefined
  if (onlyIfChanged) {
    // 当前媒体先完成；合并这期间的通知，避免图标下载接连取消壁纸解码。
    if (pending) {
      refreshAfterPending = true
      return
    }
    const checking = generation
    try {
      prepared = await resolveWallpaper(wallpaper)
    } catch {
      return
    }
    if (checking !== generation || !host) return
    if (
      appliedMedia?.src === prepared.src &&
      appliedMedia.thumb === prepared.thumb &&
      appliedMedia.type === (prepared.type ?? wallpaper.type)
    )
      return
  }
  // 原版构造函数直接挂初始壁纸，只有后续 an 调用才启动切换动画。
  const initial = generation === 0
  const current = ++generation
  if (pending) {
    pending.controller.abort()
    if (pending.switching) endSwitch(pending.wallpaper, 'cancelled')
    pending = undefined
  }
  background.classList.remove('change')
  const controller = new AbortController()
  if (wallpaper.type !== 3) {
    pending = { controller, wallpaper, switching: !initial }
    if (!initial) {
      background.classList.add('change')
      emit('switchStart', wallpaper)
      window.dispatchEvent(new Event('switch-wallpaper-start'))
    }
  }
  try {
    const media = prepared || (await resolveWallpaper(wallpaper))
    const mediaType = 'type' in media ? Number(media.type) || wallpaper.type : wallpaper.type
    if (current !== generation) return
    if (!media.src) {
      warmWallpaper(wallpaper)
      if (pending?.switching) endSwitch(wallpaper, 'cancelled')
      return
    }
    // 视频首帧解码前先显示本地封面，避免缓存已在磁盘仍呈现空白背景。
    if (initial && mediaType === 2 && media.thumb && media.thumb !== media.src) {
      // 封面解码后才启用效果，避免透明层把首屏预览再次遮黑。
      void preloadDesktopWallpaper({ src: media.thumb, thumb: '', type: 1 }, controller.signal, (decoded) => {
        if (current === generation) wallpaperStartup()?.save(startupToken, decoded, '', props.blur, props.mask)
      })
        .then(() => {
          if (current !== generation || !background || appliedMedia) return
          background.style.backgroundImage = `url(${JSON.stringify(media.thumb)})`
          background.classList.add('painted')
          wallpaperStartup()?.hide()
        })
        .catch(() => {
          /* 封面失败不影响视频首帧。 */
        })
    }
    const video = await preloadDesktopWallpaper({ ...wallpaper, ...media }, controller.signal, (decoded) => {
      if (current === generation) wallpaperStartup()?.save(startupToken, decoded, wallpaper.src, props.blur, props.mask)
    })
    if (current !== generation) {
      if (video) releaseWallpaperVideo(video)
      return
    }
    applyWallpaper({ ...wallpaper, ...media }, video)
    appliedMedia = { ...wallpaper, ...media }
    previous = { ...wallpaper }
    // 首次普通壁纸保留已保存颜色；OPFS 首次解析与后续切换才执行取色分支。
    // 原版视频只有独立封面时更新配色；无封面保留上一组颜色。
    if ((!initial || wallpaper.src.startsWith('opfs:')) && (mediaType !== 2 || (media.thumb && media.thumb !== media.src))) {
      const colors = wallpaperColors(mediaType)
      document.body.style.setProperty('--img-bg', colors.bg)
      document.body.style.setProperty('--img-text', colors.text)
      emit('colors', colors)
    }
    emit('applied', { ...wallpaper })
    if (pending?.switching) endSwitch(wallpaper, 'applied')
  } catch (error) {
    if (current !== generation) return
    if (pending?.switching) endSwitch(wallpaper, 'failed')
    emit('failure', {
      wallpaper,
      previous: previous && { ...previous },
      error: error instanceof Error ? error : Error('壁纸加载失败'),
      local: wallpaper.src.startsWith('opfs:'),
    })
  } finally {
    // 主媒体结束后停止尚未完成的封面探测，卸载不遗留媒体或定时器。
    controller.abort()
    if (current === generation) {
      pending = undefined
      background?.classList.remove('change')
      if (refreshAfterPending) {
        refreshAfterPending = false
        void renderWallpaper(true)
      }
    }
  }
}

/** 视频封面能直接用于首帧；本地缩略图生成后会覆盖它。 */
function rememberCover() {
  const api = wallpaperStartup()
  if (!api?.cover || !startupToken) return
  const thumb = props.thumb
  if (!thumb || thumb === props.source) return
  try {
    // 官方封面可能保存为旧根路径，首帧需要可直接请求的绝对地址。
    const url = thumb.startsWith('/xtab/wallpapers/') ? 'https://api.ycwlsoft.com' + thumb : new URL(thumb, location.href).href
    if (url.startsWith('https://')) api.cover(startupToken, url)
  } catch {
    /* 非法封面地址只跳过首屏缓存，不影响壁纸解析。 */
  }
}
/** 遮罩和模糊即时更新，调整参数不重启下载或视频播放。 */
function updateEffects() {
  host?.style.setProperty('--wall-blur', props.blur + 'px')
  host?.style.setProperty('--wall-mask', String(props.mask))
  wallpaperStartup()?.effects(startupToken, props.blur, props.mask)
}
/** 页面隐藏时暂停视频，返回后恢复，避免后台标签持续解码。 */
function visibilityChanged() {
  const video = background?.querySelector('video')
  if (!video) return
  if (!pageActive || document.hidden) video.pause()
  else void video.play().catch(() => {})
}
/** 刷新/离开并不触发 Vue 卸载；提前取消探测并释放解码器，BFCache 返回时重新恢复。 */
function pageHidden() {
  pageActive = false
  generation++
  if (pending) {
    pending.controller.abort()
    if (pending.switching) endSwitch(pending.wallpaper, 'cancelled')
  }
  pending = undefined
  refreshAfterPending = false
  releaseVideo()
  background?.replaceChildren()
  background?.classList.remove('painted')
  appliedMedia = undefined
}
/** 仅恢复真正离开过的页面，首次 pageshow 不重复启动壁纸。 */
function pageShown() {
  if (pageActive) return
  pageActive = true
  wallpaperStartup()?.show()
  void renderWallpaper()
}
/** 恢复联网后重试外置素材，已缓存内容不会重复下载。 */
function retryRemoteWallpaper(event: Event) {
  if (event.type === 'online' || event.type === 'xtab:wallpaper-access-updated') {
    accessGeneration++
    for (const key of warming) if (!warmingPending.has(key)) warming.delete(key)
  }
  const source = (event as CustomEvent<{ source?: string }>).detail?.source
  // 本地逻辑路径、旧根目录和扩展绝对地址都对应同一素材；外部URL保留完整查询身份。
  const key = (value: string) => {
    if (/^(chrome|moz)-extension:/.test(value)) value = new URL(value).pathname
    const path = assetPath(value)
    return path.startsWith('/media/') ? path.split(/[?#]/)[0] : path
  }
  if (source && key(source) !== key(props.source) && key(source) !== key(props.thumb)) return
  if (isRemoteMedia(props.source) || props.source.startsWith('https://')) void renderWallpaper(true)
}
onMounted(() => {
  if (!customElements.get('xtab-wallpaper')) customElements.define('xtab-wallpaper', class extends HTMLElement {})
  host = document.createElement('xtab-wallpaper')
  const shadow = host.attachShadow({ mode: 'open' })
  background = document.createElement('div')
  background.className = 'wallpaper'
  // 缓存读取期间保持透明，让 HTML 已恢复的本机预览持续可见。
  startupToken = wallpaperStartup()?.begin(props.owner || 'guest', props.source, props.type) || ''
  rememberCover()
  const style = document.createElement('style')
  style.textContent = `
    .wallpaper{position:absolute;left:0;top:0;right:0;bottom:0;overflow:hidden;opacity:0;transition:background .3s,transform .3s,height .3s,opacity .6s;background-size:cover;background-position:50%;z-index:0}
    .wallpaper.painted{opacity:1}
    .wallpaper.change{transform:scale(1.1)}
    .wallpaper.painted:after{content:'';position:absolute;left:0;top:0;width:100%;height:100%;backdrop-filter:blur(var(--wall-blur));-webkit-backdrop-filter:blur(var(--wall-blur));background-color:rgba(0,0,0,var(--wall-mask))}
    .wallpaper .wallpaper-video{position:absolute;left:0;top:0;display:block;height:100%;width:100%;object-fit:cover;animation:wallpaper-video-in .6s;transition:.3s;background-size:cover;background-repeat:no-repeat;background-position:center}
    @keyframes wallpaper-video-in{from{opacity:0}to{opacity:1}}
  `
  shadow.append(background, style)
  document.body.append(host)
  updateEffects()
  void renderWallpaper()
  // 与原版构造函数保持一致：节点挂载即就绪，不等待远程图片完成。
  queueMicrotask(() => {
    if (!host) return
    window.dispatchEvent(new Event('xtab-wallpaper-ready'))
    emit('ready')
  })
  document.addEventListener('visibilitychange', visibilityChanged)
  window.addEventListener('pagehide', pageHidden)
  window.addEventListener('pageshow', pageShown)
  window.addEventListener('online', retryRemoteWallpaper)
  window.addEventListener('xtab:media-updated', retryRemoteWallpaper)
  window.addEventListener('xtab:wallpaper-access-updated', retryRemoteWallpaper)
})
watch(
  () => [props.source, props.type, props.thumb, props.owner],
  () => {
    // 用户重新选择允许补齐重试，不因同页早先失败永久跳过该壁纸。
    warming.clear()
    warmed = undefined
    startupToken = wallpaperStartup()?.begin(props.owner || 'guest', props.source, props.type) || ''
    rememberCover()
    void renderWallpaper()
  },
)
watch(() => [props.blur, props.mask], updateEffects)
onBeforeUnmount(() => {
  pageHidden()
  document.removeEventListener('visibilitychange', visibilityChanged)
  window.removeEventListener('pagehide', pageHidden)
  window.removeEventListener('pageshow', pageShown)
  window.removeEventListener('online', retryRemoteWallpaper)
  window.removeEventListener('xtab:media-updated', retryRemoteWallpaper)
  window.removeEventListener('xtab:wallpaper-access-updated', retryRemoteWallpaper)
  host?.remove()
  host = undefined
  background = undefined
})
</script>
<!-- 壁纸按原版挂载为 body 的直接子节点，不产生可见包装层。 -->
<template><template v-if="false" /></template>
