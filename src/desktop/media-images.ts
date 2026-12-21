import { inject, onScopeDispose, ref, watch, type Ref } from 'vue'
import { isRemoteMedia, resolveMediaAsset, resourcePath } from '../media-assets'
import { isLocalIconSource, resolveLocalIconSource } from '../icon-service'
import { resolveRemoteMedia } from '../remote-media-cache'

/** 图片只在渲染层替换为缓存地址，恢复联网时重试，业务模型保留稳定路径。 */
export function useMediaImages(source: () => string[]) {
  const images = ref<Record<string, string>>({})
  const owner = inject<Ref<string>>('xtab-media-owner', ref('guest'))
  let currentOwner = owner.value
  const needsCache = (path: string) => isRemoteMedia(path) || isLocalIconSource(path) || /^https:\/\//.test(path)
  const mediaKey = (path: string) => (isRemoteMedia(path) ? resourcePath(path) : path)
  const pending = new Map<string, symbol>()
  /** 局部更新只替换对应图片的任务，其他在途图片仍可正常完成。 */
  const refresh = (updatedSource?: string) => {
    const paths = [...new Set(source().filter(Boolean))]
    const selected = updatedSource ? paths.filter((path) => mediaKey(path) === mediaKey(updatedSource)) : paths
    if (updatedSource && !selected.length) return
    if (currentOwner !== owner.value) {
      images.value = {}
      pending.clear()
      currentOwner = owner.value
    }
    if (!updatedSource) {
      for (const path of pending.keys()) if (!paths.includes(path)) pending.delete(path)
      images.value = Object.fromEntries(paths.map((path) => [path, images.value[path] || (needsCache(path) ? '' : path)]))
    }
    const requestOwner = owner.value
    for (const path of selected) {
      if (!needsCache(path)) continue
      const token = Symbol()
      pending.set(path, token)
      const isCurrent = () => pending.get(path) === token && requestOwner === owner.value
      const resolve = isRemoteMedia(path)
        ? resolveMediaAsset(path)
        : isLocalIconSource(path)
          ? resolveLocalIconSource(path)
          : resolveRemoteMedia(path, owner.value)
      void resolve
        .then((url) => {
          if (isCurrent() && url) images.value[path] = url
        })
        .catch(() => {
          // 网页直链可跨源显示但未必允许fetch；扩展有host权限并坚持缓存/文字兜底。
          if (isCurrent() && !/^(chrome|moz)-extension:$/.test(globalThis.location?.protocol || '')) images.value[path] = path
        })
        .finally(() => {
          if (pending.get(path) === token) pending.delete(path)
        })
    }
  }
  const refreshAll = () => refresh()
  /** 单项下载完成不再通知所有图标重读磁盘；无来源通知仍完整刷新。 */
  const onMediaUpdated = (event: Event) => {
    const updatedSource: unknown = (event as CustomEvent<{ source?: unknown }>).detail?.source
    refresh(typeof updatedSource === 'string' ? updatedSource : undefined)
  }
  watch(() => [source(), owner.value], refreshAll, { immediate: true })
  if (typeof window !== 'undefined') {
    window.addEventListener('online', refreshAll)
    window.addEventListener('xtab:media-updated', onMediaUpdated)
  }
  onScopeDispose(() => {
    pending.clear()
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', refreshAll)
      window.removeEventListener('xtab:media-updated', onMediaUpdated)
    }
  })
  return images
}
