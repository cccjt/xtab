import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 旧包只从项目外读取；其他开发机可通过环境变量指定归档位置。 */
export function referenceRoot() {
  const root = path.resolve(process.env.XTAB_REFERENCE_ROOT || path.join(projectRoot, '../xtab-crx-reference'))
  const relative = path.relative(projectRoot, root)
  if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new Error('XTAB_REFERENCE_ROOT 必须指向项目外的参考归档目录')
  }
  return root
}

/** 按归档内相对路径定位资源，拒绝绝对路径、父级跳转和空字节。 */
export function referencePath(relative) {
  if (typeof relative !== 'string' || !relative || /\0/.test(relative) || path.isAbsolute(relative)) throw new Error('参考资源路径无效')
  const root = referenceRoot()
  const file = path.resolve(root, relative)
  if (!file.startsWith(root + path.sep)) throw new Error('参考资源路径超出归档目录')
  return file + (/[\\/]$/.test(relative) ? path.sep : '')
}
