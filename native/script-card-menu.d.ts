export interface CardMenuItem {
  key: string
  id: string
  label: string
  title: string
  disabled: boolean
  divider: boolean
}
export declare const cardMenuItems: Map<string, CardMenuItem[]>
export declare function cardMenuKey(id: string): string
export declare function normalizeCardMenuItem(item: unknown): CardMenuItem | null
export declare function registerCardMenu(entryId: string, item: unknown, onClick: () => void): boolean
export declare function updateCardMenu(entryId: string, id: string, patch: unknown): boolean
export declare function unregisterCardMenu(entryId: string, id: string): boolean
export declare function clearCardMenu(entryId: string): void
export declare function invokeCardMenu(key: string): boolean
