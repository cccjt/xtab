<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { resolvePickerWallpaper } from './wallpaper-local'

const props = defineProps<{ source: string; type: number; thumb: string; blur: number; mask: number }>()
let host: HTMLElement | undefined
let background: HTMLDivElement | undefined
let generation = 0
/** 使用原版自定义元素和 Shadow DOM，遮罩归入 ::after，图片/纯色/视频共享一个容器。 */
async function renderWallpaper() {
  if (!host || !background) return
  const current = ++generation
  let source = props.source,
    thumb = props.thumb
  // OPFS 快照保留稳定地址，渲染时再解析；过期异步读取不能覆盖新壁纸。
  try {
    const media = await resolvePickerWallpaper({ src: source, thumb })
    if (current !== generation || !host || !background) return
    source = media.src
    thumb = media.thumb
  } catch {
    if (current !== generation) return
    source = ''
    thumb = ''
  }
  host.style.setProperty('--wall-blur', props.blur + 'px')
  host.style.setProperty('--wall-mask', String(props.mask))
  if (props.type === 2) {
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
  } else {
    background.replaceChildren()
    background.style.cssText = props.type === 3 ? `background:${source}` : `background-image:url(${JSON.stringify(source)})`
  }
}
/** 页面隐藏时暂停视频，返回后恢复，避免后台标签持续解码。 */
function visibilityChanged() {
  const video = background?.querySelector('video')
  if (!video) return
  if (document.hidden) video.pause()
  else void video.play().catch(() => {})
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
  renderWallpaper()
  document.addEventListener('visibilitychange', visibilityChanged)
})
watch(() => [props.source, props.type, props.thumb, props.blur, props.mask], renderWallpaper)
onBeforeUnmount(() => {
  generation++
  document.removeEventListener('visibilitychange', visibilityChanged)
  const video = background?.querySelector('video')
  if (video) {
    video.pause()
    video.removeAttribute('src')
    video.load()
  }
  host?.remove()
})
</script>
<!-- 壁纸按原版挂载为 body 的直接子节点，不产生可见包装层。 -->
<template><template v-if="false" /></template>
