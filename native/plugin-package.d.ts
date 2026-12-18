/** 插件包解析结果：manifest 校验后的可保存字段。 */
export interface PluginAsset {
  path: string
  size: number
  type: string
}

export interface PluginPackage {
  name: string
  version: string
  description: string
  category: string
  size: string
  source: string
  files: number
  entry: string
  assets: PluginAsset[]
}

export interface ParsedPluginPackage {
  manifest: Record<string, unknown>
  entry: string
  source: string
  files: Map<string, Uint8Array>
  assets: PluginAsset[]
  total: number
}

/** 读取 zip 插件包；校验入口、资源路径与大小限制。 */
export function readPluginPackage(file: Blob): Promise<PluginPackage>
/** 解析完整插件包，返回全部资源。 */
export function parsePluginPackage(buffer: ArrayBuffer): Promise<ParsedPluginPackage>
export interface ZipArchiveLimits {
  maxBytes?: number
  maxFiles?: number
  maxFile?: number
  maxTotal?: number
}
/** 读取普通 ZIP 归档的全部文件，路径与 CRC 校验规则同插件包。 */
export function parseZipArchive(buffer: ArrayBuffer, limits?: ZipArchiveLimits): Promise<Map<string, Uint8Array>>
/** 把源码中静态资源路径替换为本机 data 地址。 */
export function inlinePluginAssets(
  files: Map<string, Uint8Array>,
  source: string,
): { code: string; inlined: number; skipped: number }
export function fileMime(name: string): string
export function bytesToBase64(bytes: Uint8Array): string
export function bytesToDataUrl(name: string, bytes: Uint8Array): string
export function isEncryptedPackage(buffer: ArrayBuffer): boolean
export function decryptPluginPackage(pluginKey: string, buffer: ArrayBuffer): Promise<ArrayBuffer>
export function sha256Hex(buffer: ArrayBuffer): Promise<string>
