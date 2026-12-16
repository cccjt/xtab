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
export function deletePluginPackage(key: string, ifAvailable?: boolean, olderThan?: number): Promise<boolean | undefined>
/** 活动组件共享使用锁；返回幂等释放函数。 */
export function retainPluginPackage(key: string): Promise<() => void>
/** 仅分页读取键，避免后台巡检同时加载全部解压资源。 */
export function listPluginPackageKeys(after?: string, limit?: number): Promise<{ keys: string[]; next: string }>
/** 网络请求开始即占用组件锁；清理使用非等待模式，避免阻塞设置保存。 */
export function withPluginPackageLock<T>(key: string, operation: () => Promise<T>, ifAvailable?: boolean): Promise<T>
/** 包更新/删除后通知当前页和其他页面丢弃旧运行缓存。 */
export function onPluginPackageChange(listener: (key: string) => void): () => void
/** 注册组件资源提供器：编辑器保存的本机资源优先于云端包解析。 */
export function setPluginResourceProvider(
  provider: ((key: string) => Promise<Map<string, Uint8Array> | null> | Map<string, Uint8Array> | null) | null,
): void
export function resolvePluginSource(key: string, source: string): Promise<{ code: string; inlined: number; skipped: number; entry: string }>
export function readPluginFile(key: string, path: string, mode?: 'dataurl' | 'text' | 'base64'): Promise<string>
export function pluginPackageAssets(key: string): Promise<{ path: string; size: number; type: string }[]>
