import { inject, onScopeDispose, ref, watch, type Ref } from 'vue'
import { isRemoteMedia, resolveMediaAsset } from '../media-assets'
import { resolveRemoteMedia } from '../remote-media-cache'

/** 图片只在渲染层替换为缓存地址，恢复联网时重试，业务模型保留稳定路径。 */
export function useMediaImages(source: () => string[]) {
  const images = ref<Record<string, string>>({})
  const owner = inject<Ref<string>>('xtab-media-owner', ref('guest'))
  let currentOwner = owner.value
  const needsCache = (path: string) => isRemoteMedia(path) || /^https:\/\//.test(path)
  let generation = 0
  const refresh = () => {
    const current = ++generation
    if (currentOwner !== owner.value) {
      images.value = {}
      currentOwner = owner.value
    }
    const paths = [...new Set(source().filter(Boolean))]
    images.value = Object.fromEntries(paths.map((path) => [path, images.value[path] || (needsCache(path) ? '' : path)]))
    for (const path of paths) {
      if (!needsCache(path)) continue
      const resolve = isRemoteMedia(path) ? resolveMediaAsset(path) : resolveRemoteMedia(path, owner.value)
      void resolve
        .then((url) => {
          if (current === generation && url) images.value[path] = url
        })
        .catch(() => {
          // 网页直链可跨源显示但未必允许fetch；扩展有host权限并坚持缓存/文字兜底。
          if (current === generation && !/^(chrome|moz)-extension:$/.test(globalThis.location?.protocol || '')) images.value[path] = path
        })
    }
  }
  watch(() => [source(), owner.value], refresh, { immediate: true })
  if (typeof window !== 'undefined') {
    window.addEventListener('online', refresh)
    window.addEventListener('xtab:media-updated', refresh)
  }
  onScopeDispose(() => {
    generation++
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', refresh)
      window.removeEventListener('xtab:media-updated', refresh)
    }
  })
  return images
}
