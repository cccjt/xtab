import { readStore } from '../storage'
import { validVersion } from './manifest'
import type { InstalledComponent } from './types'

export const INSTALLED_COMPONENTS_KEY = 'component-installed-v1'
/** 后续安装器成功激活后写入 {schema:1,components:[...]}；旧内置目录不是安装登记。 */
export async function readInstalledComponents(): Promise<InstalledComponent[]> {
  const raw = await readStore<{ schema: number; components: unknown[] }>(INSTALLED_COMPONENTS_KEY)
  if (raw?.schema !== 1 || !Array.isArray(raw.components) || raw.components.length > 200) return []
  const installed: InstalledComponent[] = []
  const seen = new Set<string>()
  for (const value of raw.components) {
    if (!value || typeof value !== 'object') continue
    const entry = value as Record<string, unknown>
    if (typeof entry.id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(entry.id) || !validVersion(entry.version) || seen.has(entry.id))
      continue
    if (entry.sha256 !== undefined && (typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256))) continue
    seen.add(entry.id)
    installed.push({ id: entry.id, version: entry.version, ...(entry.sha256 ? { sha256: entry.sha256 as string } : {}) })
  }
  return installed
}
