export interface DesktopCardRuntime {
  id: string
  name(): string
  pluginId?(): string
  status(): Record<string, any>
  changeView(view: string, params?: Record<string, unknown>): unknown | Promise<unknown>
  updateDetail(options: Record<string, unknown>): unknown | Promise<unknown>
  runDebug?(code: string, sink: (event: unknown) => void): unknown
  stopDebug?(): unknown
}
export function registerDesktopCard(api: DesktopCardRuntime): () => void
export function listDesktopCards(): DesktopCardRuntime[]
export function matchDesktopCards(list: DesktopCardRuntime[], target: { id?: string; pluginId?: string }): DesktopCardRuntime[]
export function desktopSummary(): Record<string, any>[]
export function attachDesktopDebug(): Promise<Record<string, any>[]>
export function detachDesktopDebug(): void
export function installDesktopDebug(context: Record<string, any>): void
export function handleDesktopCommand(command: any, runCommand: () => Promise<any>): Promise<any>
