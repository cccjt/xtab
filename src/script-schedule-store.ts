import { readStore, writeStore } from './storage'
/** 仅可信桌面调用的调度元数据存储，与脚本业务键空间分离。 */
export async function scriptScheduleStore(params: Record<string, unknown>): Promise<unknown> {
  if (typeof params.id !== 'string' || !params.id) throw Error('调度任务标识无效')
  const key = 'script-schedule:' + params.id
  if (params.action === 'get') return (await readStore(key)) ?? null
  if (params.action === 'set') {
    await writeStore(key, params.value)
    return
  }
  throw Error('不支持此调度存储操作')
}
