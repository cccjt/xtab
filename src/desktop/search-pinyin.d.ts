export function flattenSearchEntries(groups: Record<string, unknown>[]): Record<string, unknown>[]
export function createPinyinQuery<T extends Record<string, unknown>>(items: T[], keys?: string[]): (query: string, limit?: number) => T[]
