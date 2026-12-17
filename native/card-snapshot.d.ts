export const SNAPSHOT_PREFIX: string
export function snapshotImage(value: unknown): string
export function snapshotSignature(item: unknown): string
export function snapshotLease(owner: string, id: string, signature: string, packageKey: string): string
export function readCardSnapshot(owner: string, id: string, signature: string, theme: string): { image: string; width: number; height: number } | null
export function saveCardSnapshot(owner: string, id: string, signature: string, theme: string, packageKey: string, value: unknown, epoch: string): boolean
export function sweepCardSnapshots(now?: number): void
export function reconcileCardSnapshots(owner: string, desktop: unknown): void
export function invalidatePackageSnapshots(packageKey: string): void
export function clearCardSnapshots(): void
