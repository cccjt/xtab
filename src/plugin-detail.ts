import { api, ApiError } from './auth'
import { isOfficialCloudPluginId, retiredOfficialCloudPluginKind } from './desktop/official-cloud-plugin-ids'

const pendingMine = new Map<string, Promise<Record<string, unknown>[]>>()

/** 同一会话并发查询作者记录时合并请求；不跨请求缓存私有源码或发布状态。 */
async function ownPlugins(token: string): Promise<Record<string, unknown>[]> {
  const pending = pendingMine.get(token)
  if (pending) return pending
  const task = api<{ list?: Record<string, unknown>[] }>('/xtab/plugin/mine', token, undefined, undefined, { timeout: 8000 }).then(
    (value) => (Array.isArray(value?.list) ? value.list : []),
  )
  pendingMine.set(token, task)
  try {
    return await task
  } finally {
    pendingMine.delete(token)
  }
}

/** 公开详情只返回已发布快照；未发布的作者草稿必须从鉴权后的 mine 读取。 */
export async function readCloudPluginDetail(id: string, token?: string): Promise<Record<string, unknown>> {
  // 已核实退役的编号由桌面迁移处理；迁移期间使用原缓存，不再探测失效接口。
  if (retiredOfficialCloudPluginKind(id)) throw new ApiError('旧官方组件正在迁移，请使用新的官方组件', 410)
  if (token && !isOfficialCloudPluginId(id)) {
    const own = (await ownPlugins(token).catch(() => [])).find((row) => row?.id === id)
    // 有线上快照的待审核版本仍查询公开详情，不能把作者草稿误当成已发布更新。
    if (own && own.published === false && !own.liveVersion) return { ...own, privateDraft: true }
  }
  return api<Record<string, unknown>>('/xtab/plugin/detail', token, undefined, { id }, { timeout: 8000 })
}
