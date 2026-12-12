export function packageKeyOf(config: Record<string, unknown> | null | undefined): string
export function savePluginPackage(
  key: string,
  buffer: ArrayBuffer,
  meta?: { digest?: string; entry?: string; version?: string; openSource?: boolean },
): Promise<unknown>
export function readPluginPackageRecord(key: string): Promise<
  { key: string; blob: Blob; size: number; digest: string; entry: string; version: string; openSource: boolean; savedAt: number } | null
>
export function hasPluginPackage(key: string): Promise<boolean>
export function deletePluginPackage(key: string): Promise<void>
export function resolvePluginSource(key: string, source: string): Promise<{ code: string; inlined: number; skipped: number; entry: string }>
export function readPluginFile(key: string, path: string, mode?: 'dataurl' | 'text' | 'base64'): Promise<string>
export function pluginPackageAssets(key: string): Promise<{ path: string; size: number; type: string }[]>
