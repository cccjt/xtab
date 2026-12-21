/** 浏览器或运行时抛出的技术性英文错误转换为面向普通用户的中文提示。 */
const TECHNICAL_PATTERNS: Array<[RegExp, string]> = [
  [/Unexpected end of JSON input/gi, '数据格式异常'],
  [/Unexpected token .*? in JSON.*/gi, '数据格式异常'],
  [/(?:is not valid JSON|JSON\.parse)/gi, '数据格式异常'],
  [/Failed to execute '.*?' on 'Storage': .*?exceeded the quota\.?/gi, '本地存储空间不足'],
  [/Failed to fetch|NetworkError when attempting to fetch resource\.?/gi, '网络连接失败，请检查网络后重试'],
]

/**
 * 统一界面错误文案：
 * - 已包含中文的提示（业务/接口返回）保持原样，仅替换其中夹带的技术性英文片段；
 * - 纯英文的技术异常按常见类型映射为中文，无法识别时使用调用方提供的兜底文案。
 */
export function friendlyError(reason: unknown, fallback = '操作失败，请稍后重试。'): string {
  const message = typeof reason === 'string' ? reason : reason instanceof Error ? reason.message : ''
  const name = reason instanceof Error ? reason.name : ''
  const text = message.trim()
  if (!text) return fallback
  if (/[\u3400-\u9fff]/.test(text)) {
    let result = text
    for (const [pattern, label] of TECHNICAL_PATTERNS) result = result.replace(pattern, label)
    return result
  }
  const haystack = `${name} ${text}`
  if (/quota|storage (?:is )?full/i.test(haystack)) return '本地存储空间不足'
  if (/unexpected (?:end of json|token)|json/i.test(haystack)) return '数据格式异常，无法读取'
  if (/failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(haystack))
    return '网络连接失败，请检查网络后重试'
  if (/timeout|timed out|aborted|abort/i.test(haystack)) return '请求超时，请稍后重试'
  return fallback
}
