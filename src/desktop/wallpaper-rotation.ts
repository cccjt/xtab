import type { Desktop, Json } from '../native-model'
import {
  defaultWallpaperPickerService,
  preloadPickerWallpaper,
  switchDesktopWallpaper,
  type WallpaperItem,
  type WallpaperPickerService,
} from './wallpaper-picker'

interface RotationOptions {
  desktop(): Desktop
  change(snapshot: Desktop): void
  namespace: string
  service?: WallpaperPickerService
  now?: () => number
  readTime?: () => number
  writeTime?: (value: number) => void
  preload?: (item: WallpaperItem) => Promise<void>
  error?: (message: string) => void
}
/** 原版桥接 localStorage 是页内副本，wallpaperSwitchTime 不在快照白名单中。 */
export function createWallpaperRotation(options: RotationOptions) {
  const now = options.now || Date.now
  const service = options.service || defaultWallpaperPickerService
  const preload = options.preload || preloadPickerWallpaper
  const readTime = options.readTime || (() => 0)
  const writeTime = options.writeTime || (() => {})
  let lastTime = readTime(),
    lastDay = '',
    pending = false,
    disposed = false
  let previousHours = Number((options.desktop().baseConfig.wallpaper as Record<string, Json>)?.time || 0)
  /** 设置更换间隔从操作时刻开始计算，保持原版 setTime 行为。 */
  function configured() {
    const hours = Number((options.desktop().baseConfig.wallpaper as Record<string, Json>)?.time || 0)
    if (hours !== previousHours) {
      previousHours = hours
      if (hours > 0) {
        lastTime = now()
        writeTime(lastTime)
      }
    }
  }
  /** 异步下载只合并最新壁纸字段；用户中途主动换图时丢弃旧请求。 */
  async function tick() {
    if (pending || disposed) return
    configured()
    const desktop = options.desktop(),
      wall = (desktop.baseConfig.wallpaper || {}) as Record<string, Json>
    const stamp = now(),
      date = new Date(stamp)
    const day = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
    // 开启轮换后统一服从后端图库策略；未开启时保留用户选择的每日必应更新。
    const daily = Number(wall.time || 0) <= 0 && Number(wall.type) === 0 && lastDay !== day
    const due = Number(wall.time) > 0 && lastTime + Number(wall.time) * 3600000 < stamp
    if (!daily && !due) return
    pending = true
    const identity = String(wall.src || ''),
      originalType = Number(wall.type)
    try {
      let item: WallpaperItem
      if (daily) {
        const result = (await service.request({ action: 'bingToday' })) as Record<string, unknown>
        if (!result.fullSrc) throw Error(String(result.message || '必应壁纸暂不可用'))
        item = {
          id: 'bing-today',
          src: String(result.fullSrc),
          thumb: String(result.fullSrc),
          name: String(result.enddate || ''),
          type: 0,
          source: 'bing',
        }
      } else {
        // 原版到期检查即记录本次时间，即使接口暂无地址也保留本页的检查时间。
        lastTime = stamp
        writeTime(stamp)
        const snapshot = await switchDesktopWallpaper(desktop, service)
        if (snapshot === desktop) return
        const next = snapshot.baseConfig.wallpaper as Record<string, Json>
        item = {
          id: String(next.src),
          src: String(next.src),
          thumb: String(next.thumb),
          name: String(next.name),
          type: Number(next.type),
          source: String(next.source),
        }
      }
      await preload(item)
      const latest = options.desktop(),
        current = (latest.baseConfig.wallpaper || {}) as Record<string, Json>
      if (disposed || String(current.src || '') !== identity || Number(current.type) !== originalType) return
      if (!daily && Number(current.time) <= 0) return
      if (daily) lastDay = day
      if (
        current.src !== item.src ||
        current.thumb !== item.thumb ||
        (daily && current.name !== item.name) ||
        Number(current.type) !== item.type
      ) {
        const snapshot = JSON.parse(JSON.stringify(latest)) as Desktop
        snapshot.baseConfig.wallpaper = {
          ...current,
          src: item.src,
          thumb: item.thumb,
          type: item.type,
          name: item.name,
          ...(!daily ? { source: item.source } : {}),
        }
        options.change(snapshot)
      }
    } catch (reason) {
      if (!disposed) options.error?.(reason instanceof Error ? reason.message : '自动壁纸更新失败')
    } finally {
      pending = false
    }
  }
  return {
    tick,
    configured,
    dispose() {
      disposed = true
    },
  }
}
