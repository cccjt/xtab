import { api } from './auth'
import { readStore, writeStore } from './storage'
import { createClientInit, mediaLock, type ComponentManifestEntry, type InitState } from './media-manifest'

const INIT_KEY = 'clientInitV1'
// 与媒体 init 共用 clientInitV1 和跨页锁：网页版也能拿到组件清单，扩展版不会重复请求。
const initialize = createClientInit({
  read: () => readStore<InitState>(INIT_KEY),
  write: (value) => writeStore(INIT_KEY, value),
  request: () =>
    api<{ mediaVersion: string; wallpaperVersion?: string; components?: unknown }>(
      '/xtab/init',
      undefined,
      undefined,
      undefined,
      { timeout: 8000 },
    ),
  now: Date.now,
  lock: mediaLock,
  notify: async () => undefined,
})

/** 页面打开时执行一次共享 init，返回已发布组件清单；多个标签页共享 5 分钟窗口。 */
export async function runComponentInit(): Promise<ComponentManifestEntry[] | undefined> {
  await initialize()
  return readInitComponents()
}

/** 只读取上次 init 已确认的清单，不发起网络请求。 */
export async function readInitComponents(): Promise<ComponentManifestEntry[] | undefined> {
  return (await readStore<InitState>(INIT_KEY))?.components
}
