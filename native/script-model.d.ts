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
}
export interface ScriptHeaderFields {
  name?: string
  description?: string
  category?: string
  size?: string
}
export declare function scriptHeaderFields(value: string): ScriptHeaderFields | null
export declare function scriptMetadata(value: string): ScriptMetadata
export declare function scriptPageCapable(value: string): boolean
export declare function scriptSource(value: string): string
export declare function websiteUrl(value: unknown): string
export declare function jsonValue(value: unknown): unknown
export declare function scriptMessage(
  event: MessageEvent,
  source: Window | null | undefined,
  run: string,
): boolean
