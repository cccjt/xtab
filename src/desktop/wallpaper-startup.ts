/** HTML 解析阶段已安装的绘制缓存；测试或其他入口缺少时正常跳过。 */
export function wallpaperStartup() {
  if (typeof window === 'undefined') return
  return (
    window as Window & {
      __XTAB_WALLPAPER_PAINT__?: {
        begin(owner: string, source: string, type: number): string
        save(token: string, media: HTMLImageElement | HTMLVideoElement | undefined, background: string, blur: number, mask: number): void
        cover(token: string, url: string): void
        effects(token: string, blur: number, mask: number): void
        hide(): void
        show(): void
        clear(): void
      }
    }
  ).__XTAB_WALLPAPER_PAINT__
}
