export interface ScriptHostOptions {
  component: string
  /** 跨页入口共享业务数据，调度和网络仍按 component 隔离。 */
  storageComponent?: string
  runId: string
  preview?: boolean
  initialStorage?: Record<string, unknown>
  send: (value: Record<string, unknown>) => void
  onDetail: (view: string, options?: Record<string, unknown>) => unknown
  onError?: (error: unknown) => void
  onPage?: (params?: Record<string, unknown>) => unknown
  onRoute?: (params?: Record<string, unknown>) => unknown
  user?: () => { id: string; name: string; avatar: string } | null
  call?: (service: string, params?: Record<string, unknown>) => Promise<unknown>
  /** 插件包资源读取；缺少包时由实现给出明确错误。 */
  readFile?: (params?: { path?: string; mode?: 'dataurl' | 'text' | 'base64' }) => Promise<unknown>
  /** 宿主代理媒体播放；由宿主创建非沙箱视频层并校验参数。 */
  onMedia?: (params?: Record<string, unknown>) => unknown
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
