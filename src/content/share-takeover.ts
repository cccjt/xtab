/**
 * 官网固定域名的详情分享链接接管脚本：
 * 命中 plugin.html 详情哈希（#/d/ 短路由与旧 #/detail/ 路由）时通知后台把当前标签切换到扩展内详情页。
 */
function notifyShareTakeover(): void {
  const detailHash = location.hash.startsWith('#/d/') || location.hash.startsWith('#/detail/')
  if (location.pathname !== '/plugin.html' || !detailHash) return
  const runtime = (globalThis as { chrome?: typeof chrome }).chrome?.runtime
  if (!runtime?.id || typeof runtime.sendMessage !== 'function') return
  try {
    const pending = runtime.sendMessage({ type: 'shareTakeover', href: location.href })
    void Promise.resolve(pending).catch(() => undefined)
  } catch {
    /* 扩展更新或停用期间忽略接管通知。 */
  }
}

notifyShareTakeover()
window.addEventListener('hashchange', notifyShareTakeover)
window.addEventListener('popstate', notifyShareTakeover)
