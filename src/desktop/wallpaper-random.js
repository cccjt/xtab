/** 复用原版本地服务映射；未来服务接通后仍沿用同一 data/thumb 协议。 */
export async function requestRandomWallpaper(category) {
  // 本地服务注册浏览器桥接函数，等实际点击或启动检查再加载，保持模块可独立测试。
  const { b } = await import('../../native/content-api.js')
  const ratio = globalThis.devicePixelRatio || 1
  const screen = globalThis.screen || { width: 0, height: 0 }
  const params = { sr: `${Math.trunc(screen.width * ratio)}x${Math.trunc(screen.height * ratio)}` }
  if (category) params.category = category
  return b.get('/wallpaper/random', { params })
}
