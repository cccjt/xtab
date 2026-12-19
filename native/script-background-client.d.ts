export interface BackgroundRuntimeListItem {
  itemId: string
  name: string
  state: 'starting' | 'running' | 'stopped'
  startedAt: number
  error: string
  declaredAutoStart: boolean
  autoStartEnabled: boolean
  scriptEnabled: boolean
}

export interface BackgroundRuntimeListResult {
  supported: boolean
  limit: number
  items: BackgroundRuntimeListItem[]
}

export interface BackgroundStateValue {
  state: 'starting' | 'running' | 'stopped'
  startedAt: number
  error: string
}

export interface BackgroundBridge {
  connect(options?: { start?: boolean }): Promise<BackgroundStateValue>
  post(data?: unknown): Promise<unknown>
  stop(): Promise<BackgroundStateValue>
  dispose(): void
  handleService(params?: Record<string, unknown>): Promise<unknown>
  readonly state: string
  readonly error: string
}

export declare function listBackgroundRuntimes(): Promise<BackgroundRuntimeListResult>
export declare function startBackgroundRuntime(itemId: string): Promise<unknown>
export declare function stopBackgroundRuntime(itemId: string): Promise<unknown>
export declare function setBackgroundAutoStart(
  itemId: string,
  enabled: boolean,
): Promise<{ itemId: string; autoStartEnabled: boolean }>
export declare function createBackgroundBridge(
  itemId: string,
  callbacks?: {
    onBroadcast?: (data: unknown) => void
    onState?: (state: BackgroundStateValue) => void
  },
): BackgroundBridge
