/** 自定义屏蔽规则：按行声明域名、通配子域名或「域名/路径」前缀。 */

export interface ParsedBlockRule {
  /** 小写主机模式，不含协议、端口与路径。 */
  host: string
  /** 小写路径前缀；空字符串表示匹配整站。 */
  path: string
}

function escapeRegExp(value: string): string {
  return value.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
}

/** 解析单条规则；注释、空行与无效主机返回 null。 */
export function parseBlockRule(value: unknown): ParsedBlockRule | null {
  if (typeof value !== 'string') return null
  let text = value.trim()
  if (!text || text.startsWith('#') || text.startsWith('!')) return null
  const scheme = /^[a-z][a-z\d+.-]*:\/\//i.exec(text)
  if (scheme) text = text.slice(scheme[0].length)
  else if (text.startsWith('//')) text = text.slice(2)
  if (!text) return null
  const slash = text.indexOf('/')
  const authority = slash < 0 ? text : text.slice(0, slash)
  const path = slash < 0 ? '' : text.slice(slash).toLowerCase()
  // 去掉 userinfo 与端口，只保留主机名。
  const host = (authority.split('@').pop() || '').replace(/:\d+$/, '').toLowerCase().replace(/\.+$/, '')
  if (!host || host.length > 253 || /[\s\u0000-\u001f\u007f]/.test(host)) return null
  if (!/^[a-z0-9*](?:[a-z0-9*.-]*[a-z0-9*])?$/.test(host)) return null
  if (host.includes('*') && !/^(\*\.)?[a-z0-9*-]+(?:\.[a-z0-9*-]+)*$/.test(host)) return null
  return { host, path }
}

function hostMatches(pattern: string, hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, '')
  if (!host) return false
  if (pattern === '*') return true
  if (pattern.startsWith('*.') && !pattern.slice(2).includes('*')) {
    const suffix = pattern.slice(2)
    return host === suffix || host.endsWith('.' + suffix)
  }
  if (pattern.includes('*')) {
    // 通配符按任意字符段匹配，其余字符按字面量匹配。
    const source = pattern.split('*').map(escapeRegExp).join('.*')
    return new RegExp('^' + source + '$').test(host)
  }
  // 裸域名同时匹配自身与其子域名。
  return host === pattern || host.endsWith('.' + pattern)
}

function pathMatches(rulePath: string, pathname: string): boolean {
  if (!rulePath || rulePath === '/') return true
  return pathname.toLowerCase().startsWith(rulePath)
}

/** 判断目标地址是否命中规则；目标可为绝对网址或单独主机名。 */
export function matchBlockRule(rule: string, target: string): boolean {
  const parsed = parseBlockRule(rule)
  if (!parsed) return false
  let hostname = ''
  let pathname = '/'
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(target) ? target : 'https://' + target)
    hostname = url.hostname
    // 规则可粘贴完整结果页地址（含查询参数），比较路径与查询串前缀。
    pathname = url.pathname + url.search || '/'
  } catch {
    return false
  }
  return hostMatches(parsed.host, hostname) && pathMatches(parsed.path, pathname)
}

/** 返回首个命中的规则原文，未命中返回 null。 */
export function findBlockedRule(target: string, rules: readonly string[]): string | null {
  for (const rule of rules) if (matchBlockRule(rule, target)) return rule
  return null
}
