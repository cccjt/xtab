export interface ScriptMediaOptions {
  getFrame?: () => HTMLIFrameElement | null | undefined
  notify?: (mediaId: string, event: string, data?: unknown) => void
}
export interface ScriptMediaController {
  handle(params?: Record<string, unknown>): unknown
  sync(): void
  destroy(): void
}
export declare function createScriptMedia(options?: ScriptMediaOptions): ScriptMediaController
