export interface CardActivationQueue {
  enqueue<T>(job: { key: string; kind?: string; priority?: number; signal?: AbortSignal; run: (signal: AbortSignal) => T | Promise<T> }): Promise<T>
  dispose(): void
}
export function createCardActivationQueue(options?: { startupLimit?: number; maintenanceLimit?: number }): CardActivationQueue
export const cardActivationQueue: CardActivationQueue
