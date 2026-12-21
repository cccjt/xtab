export interface TaskSnapshot {
  id: string
  type: string
  label: string
  metadata: Record<string, unknown>
  status: 'staging' | 'pending' | 'running' | 'cancelling' | 'success' | 'error' | 'cancelled'
  progress: { phase?: string; loaded?: number; total?: number; [key: string]: unknown } | null
  result: unknown
  error: string
  createdAt: number
  updatedAt: number
}
export interface TaskContext {
  data: any
  files: File[]
  signal: AbortSignal
  report(progress: NonNullable<TaskSnapshot['progress']>): void
  /** 通用文件结果交付；浏览器完成保存后才成功。 */
  publish(blob: Blob, filename: string): Promise<void>
}
export interface TaskRuntime {
  register(type: string, handler: (context: TaskContext) => unknown | Promise<unknown>): void
  submit(type: string, data?: unknown, options?: { label?: string; metadata?: Record<string, unknown>; files?: Blob[] }): Promise<string>
  list(): Promise<TaskSnapshot[]>
  onChange(callback: (tasks: TaskSnapshot[]) => void): () => void
  cancel(id: string): Promise<unknown>
  dispose(): void
}
export declare function createTaskRuntime(env: {
  view: string
  storage: { getItem(key: string): Promise<unknown>; setItem(key: string, value: unknown): Promise<unknown> }
  connect?: (options: { start: boolean }) => Promise<any>
  onMessage?: (callback: (message: any) => unknown) => unknown
  broadcast?: (message: unknown) => unknown
  onState?: (callback: (state: { state: string; error?: string }) => void) => (() => void)
  output?: (params: { blob: Blob; filename: string }) => Promise<void>
}): TaskRuntime
