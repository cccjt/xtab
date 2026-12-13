export declare const SHARE_ORIGIN: string
export declare const SCRIPT_UID: RegExp
export interface ShareComponent {
  v?: number
  uid: string
  name: string
  description?: string
  source: string
  openSource?: boolean
  category?: string
  size?: string
  author?: string
  version?: string
}
export declare function newScriptUid(): string
export declare function validScriptRoute(value: unknown): string
export declare function pageHash(uid: string, route?: string): string
export declare function pageUrl(options?: { base?: string; instance?: string; uid: string; route?: string }): string
export declare function parsePageUrl(
  href: string,
  base?: string,
): { instance: string; uid: string; route: string; share: string }
export declare function shareLink(payload: string, route?: string): string
export declare function normalizeShare(value: unknown): ShareComponent
export declare function encodeShare(component: ShareComponent): Promise<string>
export declare function decodeShare(text: string): Promise<ShareComponent>
