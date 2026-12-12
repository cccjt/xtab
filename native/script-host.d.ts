export interface ScriptHostOptions {
  component: string
  runId: string
  preview?: boolean
  initialStorage?: Record<string, unknown>
  send: (value: Record<string, unknown>) => void
  onDetail: (view: string) => unknown
  onError?: (error: unknown) => void
  onPage?: (params?: Record<string, unknown>) => unknown
  onRoute?: (params?: Record<string, unknown>) => unknown
  user?: () => { id: string; name: string; avatar: string } | null
  call?: (service: string, params?: Record<string, unknown>) => Promise<unknown>
}
export interface ScriptHost {
  handle(id: string, name: string, params?: Record<string, unknown>): Promise<unknown>
  check(options?: { reconnect?: boolean }): Promise<void>
  cancel(id: string): void
  result(value: unknown): void
  route(value: string): void
  stop(): void
}
export declare function createScriptHost(options: ScriptHostOptions): ScriptHost
