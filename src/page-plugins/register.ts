import { buildPagePluginCode } from './bootstrap'
import { readPagePlugins, type PagePlugin } from './store'

/** 注册到浏览器的脚本标识前缀，用于区分其它扩展或用户脚本。 */
export const SCRIPT_PREFIX = 'xtab-page-'

interface ScriptSource {
  code?: string
  file?: string
}

interface RegistrationScript {
  id: string
  matches: string[]
  excludeMatches?: string[]
  runAt: string
  allFrames: boolean
  js: ScriptSource[]
}

export interface UserScriptApi {
  register(scripts: RegistrationScript[]): Promise<void>
  unregister(filter: { ids: string[] }): Promise<void>
  getScripts(): Promise<Array<Partial<RegistrationScript>>>
  configureWorld?(properties: { messaging?: boolean }): Promise<void>
}

export interface UserScriptCapability {
  available: boolean
  reason: string
}

/** Chrome 与 Firefox 的 userScripts 接口形状一致；缺失时说明当前内核不允许执行用户脚本。 */
export function userScriptApi(target?: unknown): UserScriptApi | null {
  const scope = globalThis as unknown as { chrome?: { userScripts?: UserScriptApi }; browser?: { userScripts?: UserScriptApi } }
  // Firefox 同时提供 browser 与 chrome 命名空间，取先可用的一组。
  const root = (target === undefined ? (scope.chrome ?? scope.browser) : target) as { userScripts?: UserScriptApi } | undefined
  const api = root?.userScripts
  return api && typeof api.register === 'function' ? api : null
}

export const PERMISSION_REASON = '请在 xTab 扩展详情页开启“允许用户脚本”；Chrome 138 之前的版本需在扩展管理页开启“开发者模式”。'

/** 接口存在不等于获准执行：兼容同步抛错与异步拒绝，不能仅检查 register。 */
export async function userScriptCapability(target?: unknown): Promise<UserScriptCapability> {
  try {
    const api = userScriptApi(target)
    if (api) {
      await api.getScripts()
      return { available: true, reason: '' }
    }
  } catch {
    /* 用户关闭权限时接口仍可能存在，需引导手动开启。 */
  }
  return { available: false, reason: PERMISSION_REASON }
}

/** 通配规则与 all_urls 都只落到扩展已获授权的 http/https 范围。 */
function patternsOf(values: string[]): string[] {
  const result: string[] = []
  for (const value of values) {
    for (const pattern of value === '<all_urls>' ? ['http://*/*', 'https://*/*'] : [value])
      if (!result.includes(pattern)) result.push(pattern)
  }
  return result
}

/** 用户排除规则与“本站停用”合并为浏览器排除范围，停用站点不再注入脚本。 */
function excludedPatterns(plugin: PagePlugin): string[] {
  const result = patternsOf(plugin.excludes)
  for (const host of plugin.siteDisabled)
    for (const pattern of [`http://${host}/*`, `https://${host}/*`]) if (!result.includes(pattern)) result.push(pattern)
  return result
}

function registration(plugin: PagePlugin): RegistrationScript {
  const excludeMatches = excludedPatterns(plugin)
  return {
    id: SCRIPT_PREFIX + plugin.id,
    matches: patternsOf(plugin.matches),
    ...(excludeMatches.length ? { excludeMatches } : {}),
    runAt: plugin.runAt,
    // 只注入主框架，避免同一页面重复执行副作用。
    allFrames: false,
    js: [{ code: buildPagePluginCode({ ...plugin, description: '' }) }],
  }
}

let registrationTask: Promise<unknown> = Promise.resolve()
/** 所有注册入口共用队列，防止旧任务在较新的启停操作后覆盖浏览器注册。 */
export function syncRegistrations(target?: unknown): Promise<{ available: boolean; reason: string; registered: number }> {
  const task = registrationTask.catch(() => undefined).then(() => reconcileRegistrations(target))
  registrationTask = task.catch(() => undefined)
  return task
}

/** 先完整读取期望状态，再只替换发生变化的脚本，保持已就绪脚本连续可用。 */
async function reconcileRegistrations(target?: unknown): Promise<{ available: boolean; reason: string; registered: number }> {
  const api = userScriptApi(target)
  if (!api) return { ...(await userScriptCapability(target)), registered: 0 }
  // 先验证权限，失败时不撤回已有注册，也不把异常当成空列表。
  let existing: Array<Partial<RegistrationScript>>
  try {
    existing = await api.getScripts()
  } catch {
    return { available: false, reason: PERMISSION_REASON, registered: 0 }
  }
  const plugins = (await readPagePlugins()).filter((plugin) => plugin.enabled)
  const desired = plugins.map(registration)
  const same = (a: Partial<RegistrationScript>, b: RegistrationScript) =>
    a.runAt === b.runAt &&
    a.allFrames === b.allFrames &&
    JSON.stringify(a.matches) === JSON.stringify(b.matches) &&
    JSON.stringify(a.excludeMatches || []) === JSON.stringify(b.excludeMatches || []) &&
    JSON.stringify(a.js) === JSON.stringify(b.js)
  const changed = desired.filter((script) => !existing.some((item) => item.id === script.id && same(item, script)))
  const obsolete = existing.filter(
    (item) => item.id?.startsWith(SCRIPT_PREFIX) && !desired.some((script) => script.id === item.id && same(item, script)),
  )
  // 允许 USER_SCRIPT 世界与宿主通信；旧版本没有该方法时保持默认配置。
  if (typeof api.configureWorld === 'function') {
    try {
      await api.configureWorld({ messaging: true })
    } catch {
      /* 部分内核不支持世界配置，注入仍可继续。 */
    }
  }
  const ours = obsolete.map((item) => item.id).filter((id): id is string => typeof id === 'string')
  // Chromium/Firefox 接收筛选对象；直接传数组会使已有组件无法更新。
  if (ours.length) await api.unregister({ ids: ours })
  if (!plugins.length) return { available: true, reason: '', registered: 0 }
  try {
    if (changed.length) await api.register(changed)
  } catch (error) {
    // 单条规则被浏览器拒绝时给出可读原因，避免整个能力被误判为可用。
    return { available: true, reason: error instanceof Error ? error.message : '网页插件注册失败', registered: 0 }
  }
  return { available: true, reason: '', registered: plugins.length }
}
