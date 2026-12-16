/** 网页端使用同源本地存储；扩展使用 chrome.storage.local，不依赖云端可用性。 */
export async function readStore<T>(key: string): Promise<T | undefined> {
  try {
    if (globalThis.chrome?.storage?.local) return (await chrome.storage.local.get(key))[key] as T | undefined
    const raw = localStorage.getItem('xtab:' + key)
    return raw === null ? undefined : (JSON.parse(raw) as T)
  } catch {
    throw Error('本地配置读取失败，已保留原数据；请勿清除浏览器存储。')
  }
}
/** 回收缓存时保护账号恢复/迁移分区；枚举或解析失败必须中止清理。 */
export async function readRecoveryDocuments(): Promise<unknown[]> {
  const matches = (key: string) => /^(browserRecovery:|legacy:|user:)/.test(key)
  if (globalThis.chrome?.storage?.local) {
    const keys = (await listStoreKeys('')).filter(matches)
    if (!keys.length) return []
    const values = await chrome.storage.local.get(keys)
    return keys.map((key) => values[key]).filter((value) => value !== undefined)
  }
  const documents: unknown[] = []
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index)
    if (key?.startsWith('xtab:') && matches(key.slice(5))) documents.push(await readStore(key.slice(5)))
  }
  return documents
}
/** 只枚举指定宿主命名空间；新浏览器优先 getKeys，避免读取缓存正文。 */
export async function listStoreKeys(prefix: string): Promise<string[]> {
  if (globalThis.chrome?.storage?.local) {
    const local = chrome.storage.local as typeof chrome.storage.local & { getKeys?: () => Promise<string[]> }
    const keys = local.getKeys ? await local.getKeys() : Object.keys(await local.get(null))
    return keys.filter((key) => key.startsWith(prefix)).sort()
  }
  const keys: string[] = []
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index)
    if (key?.startsWith('xtab:' + prefix)) keys.push(key.slice(5))
  }
  return keys.sort()
}
/** 落盘成功才返回；容量或权限失败时不清空旧配置，也不暴露存储中的敏感值。 */
export async function writeStore(key: string, value: unknown): Promise<void> {
  try {
    if (globalThis.chrome?.storage?.local) {
      await chrome.storage.local.set({ [key]: value })
      return
    }
    localStorage.setItem('xtab:' + key, JSON.stringify(value))
  } catch (error) {
    const quota = error instanceof Error && (error.name === 'QuotaExceededError' || /quota/i.test(error.message))
    throw Error(quota ? '本地存储空间不足，请先导出备份并释放空间。' : '本地配置保存失败，请检查浏览器存储权限并导出当前编辑。')
  }
  // 原生 storage 事件只通知其他页面；同一页面也需在配置成功落盘后立即刷新桌面。
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('xtab:store-changed', { detail: key }))
}
/** 删除旧分区；升级迁移失败时保留原数据，不把删除当成静默成功。 */
export async function removeStore(key: string): Promise<void> {
  try {
    if (globalThis.chrome?.storage?.local) {
      await chrome.storage.local.remove(key)
      return
    }
    localStorage.removeItem('xtab:' + key)
  } catch {
    throw Error('本地配置删除失败，请检查浏览器存储权限。')
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('xtab:store-changed', { detail: key }))
}
/** 统一订阅同页、跨标签页和扩展后台的落盘通知，页面退出时释放监听。 */
export function watchStore(changed: (key: string) => void): () => void {
  if (globalThis.chrome?.storage?.onChanged) {
    const listener = (values: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local') for (const key of Object.keys(values)) changed(key)
    }
    chrome.storage.onChanged.addListener(listener)
    return () => chrome.storage.onChanged.removeListener(listener)
  }
  const samePage = (event: Event) => changed((event as CustomEvent<string>).detail)
  const otherPage = (event: StorageEvent) => {
    if (event.key === null) changed('session')
    else if (event.key.startsWith('xtab:')) changed(event.key.slice(5))
  }
  window.addEventListener('xtab:store-changed', samePage)
  window.addEventListener('storage', otherPage)
  return () => {
    window.removeEventListener('xtab:store-changed', samePage)
    window.removeEventListener('storage', otherPage)
  }
}
/** 网页多标签页共用浏览器锁；扩展后台仍由协调器队列保证命令顺序。 */
export async function withStoreLock<T>(operation: () => Promise<T>): Promise<T> {
  if (globalThis.navigator?.locks) return navigator.locks.request('xtab:settings', operation)
  return operation()
}
