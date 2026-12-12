/** 网页插件匹配规则：解析 UserScript 头部，语义与浏览器 match pattern 保持一致。 */
export type PageRunAt = 'document_start' | 'document_end' | 'document_idle'

export interface PageRules {
  matches: string[]
  excludes: string[]
  runAt: PageRunAt
  /** 声明了匹配规则即表示插件只能在扩展里运行，网页版无法注入。 */
  extensionOnly: boolean
}

const HEADER = /^\s*\/\/\s*==UserScript==\s*\r?\n([\s\S]*?)^\/\/\s*==\/UserScript==\s*$/m
const RUN_AT: Record<string, PageRunAt> = {
  'document-start': 'document_start',
  'document-end': 'document_end',
  'document-idle': 'document_idle',
}
const PATTERN = /^(\*|https?):\/\/([^/]*)(\/.*)$/i
const HOST = /^(\*|\*\.[a-z\d-]+(?:\.[a-z\d-]+)*|[a-z\d-]+(?:\.[a-z\d-]+)*)$/i
const MATCH_LIMIT = 32

/** 只接受 http、https 与通配 scheme，避免 file 等协议把注入范围放大到本地文件。 */
export function validMatchPattern(value: string): boolean {
  if (value === '<all_urls>') return true
  const parts = PATTERN.exec(value)
  if (!parts) return false
  const host = parts[2]!
  const path = parts[3]!
  return HOST.test(host) && !/\s/.test(path)
}

/** 通配符只保留 `*`，其余正则元字符全部转义。 */
function escapePattern(value: string): string {
  return value.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
}

/** 把匹配规则转成正则；非法规则返回 null，调用方据此跳过而不是抛错。 */
export function matchPatternRegex(value: string): RegExp | null {
  if (value === '<all_urls>') return /^https?:\/\/[^/]+\/.*$/i
  if (!validMatchPattern(value)) return null
  const [, scheme, host, path] = PATTERN.exec(value)!
  const schemePart = scheme === '*' ? 'https?' : scheme!.toLowerCase()
  const hostPart = host === '*' ? '[^/]+' : host!.startsWith('*.') ? `(?:[^/]+\\.)?${escapePattern(host!.slice(2))}` : escapePattern(host!)
  return new RegExp(`^${schemePart}://${hostPart}${escapePattern(path!)}$`, 'i')
}

/** 当前地址是否命中单条规则；只处理 http/https，片段不参与匹配。 */
export function urlMatches(pattern: string, url: string): boolean {
  let target: URL
  try {
    target = new URL(url)
  } catch {
    return false
  }
  if (!['http:', 'https:'].includes(target.protocol)) return false
  return !!matchPatternRegex(pattern)?.test(target.origin + target.pathname + target.search)
}

/** 宽松读取：列表与渲染时即使历史数据有错规则也只跳过，不影响其它插件。 */
export function readPageRules(source: unknown): PageRules {
  const rules: PageRules = { matches: [], excludes: [], runAt: 'document_idle', extensionOnly: false }
  if (typeof source !== 'string') return rules
  const block = HEADER.exec(source)
  if (!block) return rules
  let runAt = ''
  for (const line of block[1]!.split(/\r?\n/)) {
    const field = /^\s*\/\/\s*@([\w-]+)(?:\s+(.*))?$/.exec(line)
    if (!field) continue
    const key = field[1]
    const value = (field[2] ?? '').trim()
    if (!value) continue
    if (key === 'match' && validMatchPattern(value) && !rules.matches.includes(value)) rules.matches.push(value)
    else if (key === 'exclude' && validMatchPattern(value) && !rules.excludes.includes(value)) rules.excludes.push(value)
    else if (key === 'run-at') runAt = value
  }
  rules.runAt = RUN_AT[runAt] || 'document_idle'
  rules.extensionOnly = rules.matches.length > 0
  return rules
}

/** 严格校验：保存和发布时非法规则必须报错，不能静默丢弃作者的意图。 */
export function validatePageRules(source: string): PageRules {
  const block = HEADER.exec(source)
  if (!block) return { matches: [], excludes: [], runAt: 'document_idle', extensionOnly: false }
  const rules: PageRules = { matches: [], excludes: [], runAt: 'document_idle', extensionOnly: false }
  let runAt = ''
  for (const line of block[1]!.split(/\r?\n/)) {
    const field = /^\s*\/\/\s*@([\w-]+)(?:\s+(.*))?$/.exec(line)
    if (!field) continue
    const key = field[1]
    const value = (field[2] ?? '').trim()
    if (key !== 'match' && key !== 'exclude' && key !== 'run-at') continue
    if (!value) throw Error(`@${key} 不能为空`)
    if (key === 'run-at') {
      if (!RUN_AT[value]) throw Error('@run-at 仅支持 document-start、document-end 或 document-idle')
      runAt = value
      continue
    }
    if (!validMatchPattern(value)) throw Error(`@${key} 格式无效：${value}`)
    const list = key === 'match' ? rules.matches : rules.excludes
    if (!list.includes(value)) list.push(value)
    if (list.length > MATCH_LIMIT) throw Error(`@${key} 最多填写 ${MATCH_LIMIT} 条`)
  }
  rules.runAt = RUN_AT[runAt] || 'document_idle'
  rules.extensionOnly = rules.matches.length > 0
  return rules
}

/** 当前地址是否应由该插件生效：至少命中一条 match，且没有命中 exclude。 */
export function rulesApply(rules: Pick<PageRules, 'matches' | 'excludes'>, url: string): boolean {
  if (!rules.matches.some((pattern) => urlMatches(pattern, url))) return false
  return !rules.excludes.some((pattern) => urlMatches(pattern, url))
}
