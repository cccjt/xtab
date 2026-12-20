import type { App, Component } from 'vue'

export interface WidgetUI {
  register(): void
  enhance(container: Element): () => void
  setTheme(theme: 'light' | 'dark'): void
  install(app: App, vue?: typeof import('vue')): void
  components: Record<'XButton' | 'XInput' | 'XSelect' | 'XSwitch' | 'XDialog', Component> | null
  dispose(): void
  message: ((input: string | FeedbackOptions, options?: FeedbackOptions) => FeedbackHandle) & Record<'success' | 'error' | 'warning' | 'info', (input: string | FeedbackOptions, options?: FeedbackOptions) => FeedbackHandle>
  notification(input: string | FeedbackOptions): FeedbackHandle
  loading(input: string | FeedbackOptions): FeedbackHandle
}
export interface FeedbackOptions { message?: string; title?: string; type?: 'success' | 'error' | 'warning' | 'info'; duration?: number }
export interface FeedbackHandle { close(): void; update(value: string | FeedbackOptions): void }
export function createWidgetUI(options?: { theme?: 'light' | 'dark'; vue?: typeof import('vue') }): WidgetUI
