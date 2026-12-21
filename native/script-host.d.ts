export interface ScriptHostOptions {
  component: string
  /** 跨页入口共享业务数据，调度和网络仍按 component 隔离。 */
  storageComponent?: string
  cacheComponent?: string
  runId: string
  preview?: boolean
  initialStorage?: Record<string, unknown>
  send: (value: Record<string, unknown>) => void
  onDetail: (view: string, options?: Record<string, unknown>) => unknown
  onError?: (error: unknown) => void
  onPage?: (params?: Record<string, unknown>) => unknown
  onRoute?: (params?: Record<string, unknown>) => unknown
  user?: () => { id: string; name: string; avatar: string } | null | Promise<{ id: string; name: string; avatar: string } | null>
  call?: (service: string, params?: Record<string, unknown>) => Promise<unknown>
  /** 插件包资源读取；缺少包时由实现给出明确错误。 */
  readFile?: (params?: { path?: string; mode?: 'dataurl' | 'text' | 'base64' }) => Promise<unknown>
  /** 宿主代理媒体播放；由宿主创建非沙箱视频层并校验参数。 */
  onMedia?: (params?: Record<string, unknown>) => unknown
  /** 隐藏后台视图：跳过页面可见性对轮询与存储检查的暂停限制。 */
  background?: boolean
  /** 默认卡片禁止使用持续媒体阻止冻结。 */
  freezeCard?: boolean
  /** 组件界面连接/控制本组件后台上下文的 RPC。 */
  onBackground?: (params?: Record<string, unknown>) => unknown
  onStaticCard?: (params: Record<string, unknown>) => unknown
  /** 通用任务输出：任务生成的 Blob 经宿主交付，完成或失败后结束。 */
  onTaskOutput?: (params?: Record<string, unknown>) => unknown
}
export interface ScriptHost {
  handle(id: string, name: string, params?: Record<string, unknown>): Promise<unknown>
  check(options?: { reconnect?: boolean }): Promise<void>
  cancel(id: string): void
  result(value: unknown): void
  route(value: string): void
  stop(): void
  waitForIdle(): Promise<void>
  canSleep(): boolean
  getWakeSchedule(): { nextRunAt: number | null; retryInterval: number | null }
}
export declare function createScriptHost(options: ScriptHostOptions): ScriptHost
