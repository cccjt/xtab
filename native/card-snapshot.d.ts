export const SNAPSHOT_PREFIX: string
export function snapshotSignature(item: unknown): string
export function sweepCardSnapshots(): void
export function reconcileCardSnapshots(owner: string, desktop: unknown): void
export function invalidatePackageSnapshots(packageKey: string): void
export function clearCardSnapshots(): void
