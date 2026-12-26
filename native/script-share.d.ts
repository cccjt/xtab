export declare const SHARE_ORIGIN: string
export declare const SCRIPT_UID: RegExp
export declare function newScriptUid(): string
export declare function shareablePluginId(value: unknown): string
export declare function validScriptRoute(value: unknown): string
export declare function pageHash(uid: string, route?: string): string
export declare function pageUrl(options?: { base?: string; instance?: string; uid: string; route?: string }): string
export declare function parsePageUrl(href: string, base?: string): { instance: string; uid: string; route: string }
export declare function detailHash(pluginId: unknown): string
export declare function detailUrl(options?: { base?: string; pluginId: unknown; data?: Record<string, unknown> }): string
export declare function parseDetailUrl(href: string, base?: string): { pluginId: string; data?: Record<string, unknown> }
