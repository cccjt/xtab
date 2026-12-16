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
  getScripts(): Promise<Array<{ id?: string }>>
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

const PERMISSION_REASON = '请在 xTab 扩展详情页开启“允许用户脚本”；Chrome 138 之前的版本需在扩展管理页开启“开发者模式”。'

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

function registration(plugin: PagePlugin): RegistrationScript {
  return {
    id: SCRIPT_PREFIX + plugin.id,
    matches: patternsOf(plugin.matches),
    ...(plugin.excludes.length ? { excludeMatches: patternsOf(plugin.excludes) } : {}),
    runAt: plugin.runAt,
    // 只注入主框架，避免同一页面多处浮动球与重复副作用。
    allFrames: false,
    js: [{ code: buildPagePluginCode({ ...plugin, description: '' }) }],
  }
}

/** 重新注册全部网页插件：先撤回本扩展的旧脚本，再按当前启停状态注册。 */
export async function syncRegistrations(target?: unknown): Promise<{ available: boolean; reason: string; registered: number }> {
  const api = userScriptApi(target)
  if (!api) return { ...(await userScriptCapability(target)), registered: 0 }
  // 先验证权限，失败时不撤回已有注册，也不把异常当成空列表。
  let existing: Array<{ id?: string }>
  try {
    existing = await api.getScripts()
  } catch {
    return { available: false, reason: PERMISSION_REASON, registered: 0 }
  }
  // 允许 USER_SCRIPT 世界与宿主通信；旧版本没有该方法时保持默认配置。
  if (typeof api.configureWorld === 'function') {
    try {
      await api.configureWorld({ messaging: true })
    } catch {
      /* 部分内核不支持世界配置，注入仍可继续。 */
    }
  }
  const ours = existing.map((item) => item.id).filter((id): id is string => typeof id === 'string' && id.startsWith(SCRIPT_PREFIX))
  // Chromium/Firefox 接收筛选对象；直接传数组会使已有组件无法更新。
  if (ours.length) await api.unregister({ ids: ours })
  const plugins = (await readPagePlugins()).filter((plugin) => plugin.enabled)
  if (!plugins.length) return { available: true, reason: '', registered: 0 }
  try {
    await api.register(plugins.map(registration))
  } catch (error) {
    // 单条规则被浏览器拒绝时给出可读原因，避免整个能力被误判为可用。
    return { available: true, reason: error instanceof Error ? error.message : '网页插件注册失败', registered: 0 }
  }
  return { available: true, reason: '', registered: plugins.length }
}
