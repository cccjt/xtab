<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { resolvePickerWallpaper } from './wallpaper-local'
import { isRemoteMedia } from '../media-assets'
import {
  preloadDesktopWallpaper,
  wallpaperColors,
  type RenderedWallpaper,
  type WallpaperColors,
  type WallpaperFailure,
  type WallpaperSwitchEnd,
} from './wallpaper-lifecycle'

const props = defineProps<{ source: string; type: number; thumb: string; blur: number; mask: number }>()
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
let pending: { controller: AbortController; wallpaper: RenderedWallpaper; switching: boolean } | undefined
let previous: RenderedWallpaper | null = null

/** 原版事件由自有窗口发布，同时以 Vue 事件通知宿主；组件不修改业务快照。 */
function endSwitch(wallpaper: RenderedWallpaper, status: WallpaperSwitchEnd['status']) {
  emit('switchEnd', { wallpaper, status })
  window.dispatchEvent(new Event('switch-wallpaper-end'))
}

/** 更换类型或卸载时停止旧视频，防止脱离 DOM 后继续播放。 */
function releaseVideo() {
  const video = background?.querySelector('video')
  if (!video) return
  video.pause()
  video.removeAttribute('src')
  video.load()
}

/** 仅已成功解码的媒体进入实际背景；沿用原版 nn 的 DOM 与样式。 */
function applyWallpaper(wallpaper: RenderedWallpaper) {
  if (!background) return
  const { src: source, thumb, type } = wallpaper
  if (type === 2) {
    background.style.background = 'none'
    let video = background.querySelector('video')
    if (!video) {
      video = document.createElement('video')
      video.className = 'wallpaper-video'
      video.autoplay = true
      video.muted = true
      video.loop = true
      video.playsInline = true
      background.replaceChildren(video)
    }
    if (video.getAttribute('src') !== source) video.src = source
    if (thumb && thumb !== source) video.poster = thumb
    else video.removeAttribute('poster')
    visibilityChanged()
  } else {
    releaseVideo()
    background.replaceChildren()
    background.style.cssText = type === 3 ? `background:${source}` : `background-image:url(${JSON.stringify(source)})`
  }
}

/** OPFS 解析和预加载都受代次约束；失败保留上一张，只把恢复请求交给宿主。 */
async function renderWallpaper() {
  if (!host || !background) return
  // 原版构造函数直接挂初始壁纸，只有后续 an 调用才启动切换动画。
  const initial = generation === 0
  const current = ++generation
  if (pending) {
    pending.controller.abort()
    if (pending.switching) endSwitch(pending.wallpaper, 'cancelled')
    pending = undefined
  }
  background.classList.remove('change')
  const wallpaper = { src: props.source, type: props.type, thumb: props.thumb }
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
    const media = await resolvePickerWallpaper(wallpaper)
    if (current !== generation) return
    await preloadDesktopWallpaper({ ...wallpaper, ...media }, controller.signal)
    if (current !== generation) return
    applyWallpaper({ ...wallpaper, ...media })
    previous = { ...wallpaper }
    // 首次普通壁纸保留已保存颜色；OPFS 首次解析与后续切换才执行取色分支。
    // 原版视频只有独立封面时更新配色；无封面保留上一组颜色。
    if ((!initial || wallpaper.src.startsWith('opfs:')) && (wallpaper.type !== 2 || (media.thumb && media.thumb !== media.src))) {
      const colors = wallpaperColors(wallpaper.type)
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
    if (current === generation) {
      pending = undefined
      background?.classList.remove('change')
    }
  }
}

/** 遮罩和模糊即时更新，调整参数不重启下载或视频播放。 */
function updateEffects() {
  host?.style.setProperty('--wall-blur', props.blur + 'px')
  host?.style.setProperty('--wall-mask', String(props.mask))
}
/** 页面隐藏时暂停视频，返回后恢复，避免后台标签持续解码。 */
function visibilityChanged() {
  const video = background?.querySelector('video')
  if (!video) return
  if (document.hidden) video.pause()
  else void video.play().catch(() => {})
}
/** 恢复联网后重试外置素材，已缓存内容不会重复下载。 */
function retryRemoteWallpaper() {
  if (isRemoteMedia(props.source)) void renderWallpaper()
}
onMounted(() => {
  if (!customElements.get('xtab-wallpaper')) customElements.define('xtab-wallpaper', class extends HTMLElement {})
  host = document.createElement('xtab-wallpaper')
  const shadow = host.attachShadow({ mode: 'open' })
  background = document.createElement('div')
  background.className = 'wallpaper'
  const style = document.createElement('style')
  style.textContent = `
    .wallpaper{position:absolute;left:0;top:0;right:0;bottom:0;transition:background .3s,transform .3s,height .3s;background-size:cover;background-position:50%;z-index:0}
    .wallpaper.change{transform:scale(1.1)}
    .wallpaper:after{content:'';position:absolute;left:0;top:0;width:100%;height:100%;backdrop-filter:blur(var(--wall-blur));-webkit-backdrop-filter:blur(var(--wall-blur));background-color:rgba(0,0,0,var(--wall-mask))}
    .wallpaper .wallpaper-video{position:relative;height:100%;width:100%;object-fit:cover;transition:.3s;background-size:cover;background-repeat:no-repeat;background-position:center}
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
  window.addEventListener('online', retryRemoteWallpaper)
})
watch(() => [props.source, props.type, props.thumb], renderWallpaper)
watch(() => [props.blur, props.mask], updateEffects)
onBeforeUnmount(() => {
  generation++
  if (pending) {
    pending.controller.abort()
    if (pending.switching) endSwitch(pending.wallpaper, 'cancelled')
  }
  pending = undefined
  document.removeEventListener('visibilitychange', visibilityChanged)
  window.removeEventListener('online', retryRemoteWallpaper)
  releaseVideo()
  host?.remove()
  host = undefined
  background = undefined
})
</script>
<!-- 壁纸按原版挂载为 body 的直接子节点，不产生可见包装层。 -->
<template><template v-if="false" /></template>
