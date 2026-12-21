import { validateDesktop, type Desktop } from './native-model'

/**
 * 导入桌面配置并生成恢复副本。
 * 组件业务数据已由独立存储和统一配置区维护，不随配置备份搬运；这里只校验配置并提交。
 */
export async function restoreScriptBackup<T>(
  snapshot: Desktop,
  commit: (snapshot: Desktop, previous?: Desktop) => Promise<T>,
  current?: Desktop,
): Promise<T> {
  const copy = validateDesktop(snapshot)
  const previous = current ? validateDesktop(current) : undefined
  return commit(copy, previous)
}
