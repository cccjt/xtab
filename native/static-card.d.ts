import type {StaticTabs, StaticTabsOptions} from './static-card-tabs.js'
export const STATIC_CARD_PREFIX: string
export const staticStyleKeys: string[]
export interface StaticCard { width: number; height: number; theme: string; tree?: any; image?: string; styles?: Record<string, string>[]; fonts?: { family: string; src: string; weight: string; style: string; stretch: string }[] }
export interface StaticRecord { card: StaticCard; tabs?: StaticTabs; action?: any; mode?: 'cover' | 'static'; refreshOnDetailClose?: boolean; nextRefreshAt?: number | null; savedAt?: number }
export function validateStaticCard(value: unknown): StaticCard | null
export function snapshotStaticCard(value: unknown): StaticCard | null
export function validateStaticAction(value: unknown): any
export function renderStaticCard(root: ShadowRoot, card: StaticCard, options?: StaticTabsOptions & {tabs?: StaticTabs}): () => void
export function createStaticCardCache(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>): {
  read(key: string): StaticRecord | null; begin(key: string): symbol; write(key: string, record: unknown, revision: symbol): boolean; invalidate(key: string): void; release(key: string, revision: symbol): void
  findLatest(identity: string[]): { key: string; record: StaticRecord } | null
  clearWhere(predicate?: (key: string) => boolean): void
}
export function staticCardCache(): ReturnType<typeof createStaticCardCache>
