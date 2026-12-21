import { validateDesktop, type Desktop } from './native-model'
import { friendlyError } from './friendly-error'
const PREFIX = 'xtab:exit:'
const INVALID = '关闭前恢复记录无效，已保留原数据'
export interface ExitCheckpoint {
  id: string
  key: string
  version: number
  baseline: Desktop
  snapshot: Desktop
  capturedAt: number
  token: string
}
/** 同步写入独立恢复记录，页面关闭不依赖异步保存完成；记录不包含登录凭据。 */
export function writeExitCheckpoint(id: string, key: string, version: number, baseline: Desktop, snapshot: Desktop): ExitCheckpoint {
  const value = {
    id,
    key,
    version,
    baseline: validateDesktop(baseline),
    snapshot: validateDesktop(snapshot),
    capturedAt: Date.now(),
    token: crypto.randomUUID(),
  }
  try {
    localStorage.setItem(PREFIX + encodeURIComponent(key) + ':' + id, JSON.stringify(value))
  } catch (error) {
    // 配额或权限失败转为中文提示，避免写入异常时把浏览器英文错误直接展示给用户。
    throw Error(friendlyError(error, '关闭前恢复记录保存失败'))
  }
  return value
}
/** 仅清除本次已确认的记录，不能清除等待保存的后续修改。 */
export function clearExitCheckpoint(value: ExitCheckpoint): void {
  const name = PREFIX + encodeURIComponent(value.key) + ':' + value.id
  const current = localStorage.getItem(name)
  if (!current) return
  try {
    if ((JSON.parse(current) as ExitCheckpoint).token === value.token) localStorage.removeItem(name)
  } catch {
    /* 损坏记录保留原样，交由启动恢复流程提示。 */
  }
}
/** 切换账号或退出登录时清除旧配置的未确认记录，避免恢复已清空的数据。 */
export function clearExitCheckpoints(key: string): void {
  if (!key) return
  const prefix = PREFIX + encodeURIComponent(key) + ':'
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const name = localStorage.key(i)
    if (name?.startsWith(prefix)) localStorage.removeItem(name)
  }
}
/** 按账号读取关闭前记录，多标签页独立记录并按保存时间依次尝试恢复。 */
export function readExitCheckpoints(key: string): ExitCheckpoint[] {
  const prefix = PREFIX + encodeURIComponent(key) + ':',
    values: ExitCheckpoint[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const name = localStorage.key(i)
    if (!name?.startsWith(prefix)) continue
    let value: ExitCheckpoint
    try {
      // 空值或截断的 JSON 与字段校验失败共用同一中文提示，不暴露解析器英文原文。
      value = JSON.parse(localStorage.getItem(name) || '') as ExitCheckpoint
    } catch {
      throw Error(INVALID)
    }
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      value.key !== key ||
      !Number.isSafeInteger(value.version) ||
      value.version < 0 ||
      typeof value.id !== 'string' ||
      name !== prefix + value.id ||
      typeof value.token !== 'string' ||
      !Number.isFinite(value.capturedAt)
    )
      throw Error(INVALID)
    values.push({ ...value, baseline: validateDesktop(value.baseline), snapshot: validateDesktop(value.snapshot) })
  }
  return values.sort((a, b) => a.capturedAt - b.capturedAt)
}
