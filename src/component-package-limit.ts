/** 组件包总大小上限：入口源码与内置资源文件按 UTF-8 字节计算，合计不超过 20 MB。 */
export const COMPONENT_PACKAGE_MAX_BYTES = 20 * 1024 * 1024

const encoder = new TextEncoder()

/** 字符串按 UTF-8 编码后的字节数；中文等非 ASCII 字符按实际字节计算，不再按字符数判断。 */
export function utf8ByteLength(value: string): number {
  return value ? encoder.encode(value).byteLength : 0
}

/** 组件包总字节数 = 入口源码字节 + 内置资源文件字节。 */
export function packageTotalBytes(source: string, resourceBytes = 0): number {
  return utf8ByteLength(source) + Math.max(0, Math.trunc(Number(resourceBytes) || 0))
}

/** 超过 20 MB 时拒绝保存、打包或提交；提示统一说明是组件包总大小。 */
export function assertComponentPackageSize(source: string, resourceBytes = 0): void {
  if (packageTotalBytes(source, resourceBytes) > COMPONENT_PACKAGE_MAX_BYTES)
    throw Error('组件包总大小不能超过 20 MB（入口源码与内置资源合计）')
}
