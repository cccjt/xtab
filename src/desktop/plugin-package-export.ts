/** 插件包导出：官方开源组件在客户端生成可被商城导入的 zip。 */
import { COMPONENT_PACKAGE_MAX_BYTES } from '../component-package-limit'

export interface PluginPackageZipEntry {
  path: string
  content: string | Uint8Array
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** 生成 DOS 时间戳；ZIP 不支持 1980 年以前的时间。 */
function dosTimestamp(date = new Date()) {
  const year = Math.max(1980, date.getFullYear())
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  }
}

/**
 * 生成不压缩的 ZIP 插件包；结构与 native/plugin-package.js 的解析器一致。
 * 官方开源组件源码很小，直接用 store 方式避免引入额外压缩依赖。
 */
export function buildPluginPackageZip(files: PluginPackageZipEntry[]): ArrayBuffer {
  if (!files.length) throw Error('插件包至少需要一个文件')
  const encoder = new TextEncoder()
  const prepared = files.map((file) => ({
    name: encoder.encode(file.path),
    data: typeof file.content === 'string' ? encoder.encode(file.content) : file.content,
  }))
  // 组件包总大小按入口源码与全部内置资源文件的 UTF-8 字节合计计算。
  const totalBytes = prepared.reduce((sum, item) => sum + item.data.length, 0)
  if (totalBytes > COMPONENT_PACKAGE_MAX_BYTES) throw Error('组件包总大小不能超过 20 MB（入口源码与内置资源合计）')
  const stamp = dosTimestamp()
  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0

  for (const item of prepared) {
    const name = item.name
    const data = item.data
    const crc = crc32(data)

    const local = new Uint8Array(30 + name.length)
    const localView = new DataView(local.buffer)
    localView.setUint32(0, 0x04034b50, true)
    localView.setUint16(4, 20, true)
    localView.setUint16(6, 0x0800, true)
    localView.setUint16(8, 0, true)
    localView.setUint16(10, stamp.time, true)
    localView.setUint16(12, stamp.date, true)
    localView.setUint32(14, crc, true)
    localView.setUint32(18, data.length, true)
    localView.setUint32(22, data.length, true)
    localView.setUint16(26, name.length, true)
    localView.setUint16(28, 0, true)
    local.set(name, 30)
    localParts.push(local, data)

    const central = new Uint8Array(46 + name.length)
    const centralView = new DataView(central.buffer)
    centralView.setUint32(0, 0x02014b50, true)
    centralView.setUint16(4, 20, true)
    centralView.setUint16(6, 20, true)
    centralView.setUint16(8, 0x0800, true)
    centralView.setUint16(10, 0, true)
    centralView.setUint16(12, stamp.time, true)
    centralView.setUint16(14, stamp.date, true)
    centralView.setUint32(16, crc, true)
    centralView.setUint32(20, data.length, true)
    centralView.setUint32(24, data.length, true)
    centralView.setUint16(28, name.length, true)
    centralView.setUint16(30, 0, true)
    centralView.setUint16(32, 0, true)
    centralView.setUint16(34, 0, true)
    centralView.setUint16(36, 0, true)
    centralView.setUint32(38, 0, true)
    centralView.setUint32(42, offset, true)
    central.set(name, 46)
    centralParts.push(central)

    offset += local.length + data.length
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0)
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  endView.setUint32(0, 0x06054b50, true)
  endView.setUint16(8, centralParts.length, true)
  endView.setUint16(10, centralParts.length, true)
  endView.setUint32(12, centralSize, true)
  endView.setUint32(16, offset, true)

  const zip = new Uint8Array(offset + centralSize + end.length)
  let position = 0
  for (const part of [...localParts, ...centralParts, end]) {
    zip.set(part, position)
    position += part.length
  }
  return zip.buffer
}
