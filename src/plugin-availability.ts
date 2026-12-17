import { apiHead } from './auth'

const checks = new Map<string, { until: number; task: Promise<boolean> }>()
/** 仅对配置清单缺失的云组件确认删除；404/服务故障不等于已删除。 */
export async function isCloudPluginDeleted(id: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id) || id.startsWith('local-')) return false
  const now = Date.now()
  for (const [key, value] of checks) if (value.until <= now) checks.delete(key)
  const previous = checks.get(id)
  if (previous) return previous.task
  // 有界内存合并，无持久缓存和清理计时器；网络故障只短暂退避。
  const record = { until: now + 30000, task: Promise.resolve(false) }
  record.task = apiHead('/xtab/plugin/runtime', { id }).then(
    (status) => {
      record.until = Date.now() + ([200, 404, 410].includes(status) ? 300000 : 30000)
      return status === 410
    },
    () => false,
  )
  checks.set(id, record)
  while (checks.size > 64) checks.delete(checks.keys().next().value!)
  return record.task
}
