export interface ScriptMetadata {
  name: string
  description: string
  version: string
  author: string
  vue: boolean
  matches: string[]
  excludes: string[]
  runAt: string
  extensionOnly: boolean
  category?: string
  size?: string
  /** 声明 @sizes：组件支持的额外尺寸，逗号或空格分隔，行x列。 */
  sizes?: string[]
  /** 声明 @background：组件源码可运行在隐藏后台上下文。 */
  background?: boolean
  /** 声明 @backgroundAutoStart true：允许用户在设置中开启随浏览器自动启动。 */
  backgroundAutoStart?: boolean
  /** 声明 @runtime webapp：静态 Web 应用包，入口由包内 index.html 提供。 */
  runtime?: 'webapp'
  /** 声明 @web-base：静态 Web 应用相对请求的解析基点。 */
  webBase?: string
}
export interface ScriptHeaderFields {
  name?: string
  description?: string
  category?: string
  size?: string
  /** @sizes 的原始声明文本，用于编辑时宽松读取。 */
  sizes?: string
}
export declare const SCRIPT_CATEGORIES: string[]
export declare function scriptHeaderFields(value: string): ScriptHeaderFields | null
/** 复制组件时只更新白名单头部字段，保留正文与其余声明。 */
export declare function updateScriptHeader(value: string, fields: ScriptHeaderFields): string
export declare function scriptSizes(value: unknown): string[]
export declare function scriptMetadata(value: string): ScriptMetadata
export declare function scriptPageCapable(value: string): boolean
export declare function scriptSource(value: string): string
export declare function websiteUrl(value: unknown): string
export declare function webBaseUrl(value: unknown): string
export declare function jsonValue(value: unknown): unknown
export declare function scriptMessage(
  event: MessageEvent,
  source: Window | null | undefined,
  run: string,
): boolean
