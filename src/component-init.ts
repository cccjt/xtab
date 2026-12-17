import { readRuntimeConfig } from './init-config'
import type { ComponentManifestEntry } from './media-manifest'

/** 组件版本和运行包摘要随 config 落盘；没有独立列表接口或轮询。 */
export async function readInitComponents(): Promise<ComponentManifestEntry[] | undefined> {
  return (await readRuntimeConfig())?.components
}
