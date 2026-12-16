export interface AssetProgress {
  done: number
  total: number
  stored: number
  failed: number
  bytes: number
}

export interface AssetPrefetchResult extends AssetProgress {
  skipped: boolean
}

export interface AssetManifestEntry {
  path: string
  size: number
  sha256: string
  group: string
}

export interface AssetManifest {
  schema: number
  base: string
  assets: AssetManifestEntry[]
  byPath: Map<string, AssetManifestEntry>
}

export function setAssetFetch(fn: typeof fetch): void
export function setAssetIndexedDB(factory: { open(name: string, version?: number): IDBOpenDBRequest }): void
export function isExtensionContext(): boolean
export function normalizeAssetPath(input: string): string
export function loadAssetManifest(): Promise<AssetManifest>
export function readStoredAsset(input: string): Promise<{ path: string; blob: Blob; sha256: string; size: number; type: string } | null>
export function sha256Hex(buffer: ArrayBuffer): Promise<string>
export function prefetchAssets(options?: { onProgress?: (progress: AssetProgress) => void; signal?: AbortSignal }): Promise<AssetPrefetchResult>
export function preloadAssetUrls(options?: { group?: string; paths?: string[] }): Promise<number>
export function resolveAssetUrlSync(input: string): string
export function resolveAssetUrl(input: string): Promise<string>
export function fetchAssetResponse(input: string, init?: RequestInit): Promise<Response>
export function isExternalAsset(input: string): Promise<boolean>
export function assetStoreStatus(): Promise<{ total: number; stored: number; cachedUrls: number }>
/** 清理当前完整有效清单已移除的外置素材。 */
export function pruneStoredAssets(): Promise<number>
