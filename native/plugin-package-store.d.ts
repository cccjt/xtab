export function packageKeyOf(config: Record<string, unknown> | null | undefined): string
export function savePluginPackage(
  key: string,
  buffer: ArrayBuffer,
  meta?: { digest?: string; entry?: string; version?: string; publishedVersion?: string; openSource?: boolean },
  validated?: import('./plugin-package.js').ParsedPluginPackage,
): Promise<unknown>
export function readPluginPackageRecord(key: string): Promise<
  { key: string; blob: Blob; size: number; digest: string; entry: string; version: string; publishedVersion?: string; openSource: boolean; savedAt: number } | null
>
export function hasPluginPackage(key: string): Promise<boolean>
/** 共享本机包解析，源码读取与资源内联不重复解压。 */
export function parseCachedPluginPackage(
  key: string,
  record: Awaited<ReturnType<typeof readPluginPackageRecord>>,
): Promise<import('./plugin-package.js').ParsedPluginPackage | null>
export function deletePluginPackage(key: string): Promise<void>
/** 注册组件资源提供器：编辑器保存的本机资源优先于云端包解析。 */
export function setPluginResourceProvider(
  provider: ((key: string) => Promise<Map<string, Uint8Array> | null> | Map<string, Uint8Array> | null) | null,
): void
export function resolvePluginSource(key: string, source: string): Promise<{ code: string; inlined: number; skipped: number; entry: string }>
export function readPluginFile(key: string, path: string, mode?: 'dataurl' | 'text' | 'base64'): Promise<string>
export function pluginPackageAssets(key: string): Promise<{ path: string; size: number; type: string }[]>
