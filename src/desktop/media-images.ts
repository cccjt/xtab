import { onScopeDispose, ref, watch } from 'vue'
import { isRemoteMedia, resolveMediaAsset } from '../media-assets'

/** 图片只在渲染层替换为缓存地址，恢复联网时重试，业务模型保留稳定路径。 */
export function useMediaImages(source: () => string[]) {
  const images = ref<Record<string, string>>({})
  let generation = 0
  const refresh = () => {
    const current = ++generation
    const paths = [...new Set(source().filter(Boolean))]
    images.value = Object.fromEntries(paths.map((path) => [path, images.value[path] || (isRemoteMedia(path) ? '' : path)]))
    for (const path of paths) {
      if (!isRemoteMedia(path)) continue
      void resolveMediaAsset(path).then((url) => {
        if (current === generation) images.value[path] = url
      })
    }
  }
  watch(source, refresh, { immediate: true })
  if (typeof window !== 'undefined') window.addEventListener('online', refresh)
  onScopeDispose(() => {
    generation++
    if (typeof window !== 'undefined') window.removeEventListener('online', refresh)
  })
  return images
}
