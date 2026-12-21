/** 副本名称统一使用中文后缀，保留提交名称的 60 字符上限。 */
export function scriptCopyName(name: string): string {
  const base = (name || '组件').replace(/(?:[（(](?:副本|拷贝)[）)])+$/, '')
  return base.slice(0, 56) + '（副本）'
}
