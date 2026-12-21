export interface StaticTabs {
  active: string
  boards: { id: string; label: string; items: { title: string; url: string; meta?: string }[]; message?: string }[]
}
export interface StaticTabsOptions {
  onOpen?: (url: string, event: MouseEvent) => void
  onChange?: (active: string) => void
  onDetail?: (event: MouseEvent) => void
}
export function validateStaticTabs(value: unknown): StaticTabs
export function renderStaticTabs(root: ShadowRoot, data: StaticTabs, options?: StaticTabsOptions): () => void
