import { api } from './auth'
import { readStore, writeStore } from './storage'
import { createClientInit, mediaLock, type ComponentManifestEntry, type InitState } from './media-manifest'

const INIT_KEY = 'componentVersionsV1'
// 版本列表独立缓存；沿用跨页锁和五分钟窗口，启动失败不逐个回退查询详情。
const initialize = createClientInit({
  read: () => readStore<InitState>(INIT_KEY),
  write: (value) => writeStore(INIT_KEY, value),
  request: async () => {
    const result = await api<{ list: unknown }>('/xtab/plugin/versions', undefined, undefined, undefined, { timeout: 8000 })
    return { mediaVersion: '', components: result.list }
  },
  now: Date.now,
  lock: mediaLock,
  notify: async () => undefined,
})

/** 首屏之后异步检查公开版本列表；多个标签页共享 5 分钟窗口。 */
export async function runComponentInit(): Promise<ComponentManifestEntry[] | undefined> {
  await initialize()
  return readInitComponents()
}

/** 只读取上次 init 已确认的清单，不发起网络请求。 */
export async function readInitComponents(): Promise<ComponentManifestEntry[] | undefined> {
  return (await readStore<InitState>(INIT_KEY))?.components
}
