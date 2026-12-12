import { createBootstrapDesktop, type Desktop, type Json } from '../native-model'
import { assetPath } from './layout'
import type { RenderedWallpaper, WallpaperFailure } from './wallpaper-lifecycle'
import { switchDesktopWallpaper } from './wallpaper-picker'

type Wallpaper = Record<string, Json>
interface WallpaperRecoveryOptions {
  desktop(): Desktop
  commit(desktop: Desktop): void
  blocked?(): boolean
  namespace?(): string
  defaults?(): Desktop | undefined
  random?(desktop: Desktop): Promise<Desktop>
}

/** 快照中的壁纸字段先收敛为对象，损坏或缺失记录不参与恢复。 */
function wall(value: Json | undefined): Wallpaper {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

/** 原路径和自有资源副本视为同一张图；封面、类型变化也代表新的选择。 */
function identity(value: Wallpaper | RenderedWallpaper): string {
  return JSON.stringify([assetPath(String(value.src || '')), Number(value.type ?? 1), assetPath(String(value.thumb || ''))])
}

/** 恢复只写原版切图字段，最新遮罩、模糊、分类及其他桌面数据始终来自宿主。 */
function replaceWallpaper(desktop: Desktop, candidate: Wallpaper): Desktop {
  const snapshot = JSON.parse(JSON.stringify(desktop)) as Desktop
  snapshot.baseConfig.wallpaper = {
    ...wall(snapshot.baseConfig.wallpaper),
    src: String(candidate.src || ''),
    thumb: String(candidate.thumb || ''),
    type: Number(candidate.type ?? 1),
    name: String(candidate.name || ''),
    source: String(candidate.source || ''),
    time: Number(candidate.time || 0),
  }
  return snapshot
}

/** 每个桌面挂载周期独立恢复；宿主同步通知选择、阻塞或命名空间变化。 */
export function createWallpaperRecovery(options: WallpaperRecoveryOptions) {
  const random = options.random || switchDesktopWallpaper
  let previous: Wallpaper | undefined
  let generation = 0
  let disposed = false
  let observed = identity(wall(options.desktop().baseConfig.wallpaper))
  let observedBlocked = !!options.blocked?.()
  let observedNamespace = options.namespace?.() || ''
  let expected = ''
  let attemptedRandom = false
  let pending: { token: number; task: Promise<boolean> } | undefined
  const failures = new Set<string>()

  /** 自己提交的恢复沿用同一次尝试预算；用户换图或阻塞变化取消旧请求。 */
  function changed() {
    const current = identity(wall(options.desktop().baseConfig.wallpaper))
    const blocked = !!options.blocked?.()
    const namespace = options.namespace?.() || ''
    if (current === observed && blocked === observedBlocked && namespace === observedNamespace) return
    generation++
    if (namespace !== observedNamespace) previous = undefined
    if (current !== expected || blocked !== observedBlocked || namespace !== observedNamespace) {
      attemptedRandom = false
      failures.clear()
    }
    expected = ''
    observed = current
    observedBlocked = blocked
    observedNamespace = namespace
  }

  /** 只接受当前壁纸实际渲染成功回执，保存完整原始元数据而不是 blob/映射地址。 */
  function applied(rendered: RenderedWallpaper) {
    changed()
    if (disposed || options.blocked?.()) return
    const current = wall(options.desktop().baseConfig.wallpaper)
    if (identity(current) !== identity(rendered)) return
    previous = JSON.parse(JSON.stringify(current)) as Wallpaper
    attemptedRandom = false
    failures.clear()
  }

  /** 迟到任务除代次外再次核对快照，防止宿主尚未执行 watcher 时写回旧图。 */
  function current(token: number, failed: string): boolean {
    return (
      !disposed &&
      !options.blocked?.() &&
      generation === token &&
      (options.namespace?.() || '') === observedNamespace &&
      identity(wall(options.desktop().baseConfig.wallpaper)) === failed
    )
  }

  /** 一个失败链里不重复提交相同媒体；无有效候选时停止，保留组件已有画面。 */
  function commitCandidate(candidate: Wallpaper, token: number, failed: string): boolean {
    const key = identity(candidate)
    if (!candidate.src || failures.has(key) || !current(token, failed)) return false
    expected = key
    options.commit(replaceWallpaper(options.desktop(), candidate))
    changed()
    return true
  }

  /** 本地默认只作最后兜底，允许宿主提供已初始化的默认桌面。 */
  function defaults(): Wallpaper {
    return wall((options.defaults?.() || createBootstrapDesktop()).baseConfig.wallpaper)
  }

  /** OPFS 失效按在线快照、成功记录、默认顺序恢复；无效本机记录不再试。 */
  function restore(token: number, failed: string, local: boolean): boolean {
    const online = wall(options.desktop().storage.wallpaperOnlineFromCloud)
    const fallback = defaults()
    const candidates = [
      ...(local && !String(online.src || '').startsWith('opfs:') ? [online] : []),
      ...(previous ? [previous] : []),
      ...(!String(fallback.src || '').startsWith('opfs:') ? [fallback] : []),
    ]
    for (const candidate of candidates) {
      if (commitCandidate(candidate, token, failed)) return true
    }
    return false
  }

  /** 远程失败只调用一次随机接口；随机图或接口再失败直接恢复已知候选。 */
  async function recover(failure: WallpaperFailure, token: number, failed: string): Promise<boolean> {
    failures.add(failed)
    const local = String(failure.wallpaper.src).startsWith('opfs:')
    if (local) return restore(token, failed, true)
    if (!attemptedRandom) {
      attemptedRandom = true
      try {
        const result = await random(JSON.parse(JSON.stringify(options.desktop())) as Desktop)
        if (!current(token, failed)) return false
        const candidate = wall(result.baseConfig.wallpaper)
        if (!String(candidate.src || '').startsWith('opfs:') && commitCandidate(candidate, token, failed)) return true
      } catch {
        // 随机服务异常仍走本页已知壁纸，不递归重试请求。
      }
    }
    return restore(token, failed, false)
  }

  /** 重复失败事件合并正在进行的恢复，过期事件和卸载后的事件直接忽略。 */
  function failed(failure: WallpaperFailure): Promise<boolean> {
    changed()
    const key = identity(failure.wallpaper)
    if (!current(generation, key)) return Promise.resolve(false)
    if (pending?.token === generation) return pending.task
    const token = generation
    const task = recover(failure, token, key)
    pending = { token, task }
    const settled = () => {
      if (pending?.task === task) pending = undefined
    }
    void task.then(settled, settled)
    return task
  }

  /** 宿主卸载即令全部回执失效，不触碰其他桌面状态。 */
  function dispose() {
    disposed = true
    generation++
    previous = undefined
    failures.clear()
  }

  return { changed, applied, failed, dispose }
}
