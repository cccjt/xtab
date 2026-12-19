export interface ScriptPageChannel {
  post(value?: unknown): void
  start(): void
  dispose(): void
}

export declare function createPageChannel(
  itemId: string,
  onMessage: (data: unknown) => void,
): ScriptPageChannel
