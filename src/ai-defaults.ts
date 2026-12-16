import { dispatch } from './coordinator'
import { pluginService } from './plugin-service'
import { readStore, writeStore, withStoreLock } from './storage'
import type { AiCommandDeps, AiDesktopPort, AiPluginPort } from './ai-commands'
import type { AiDesktopSnapshot } from './ai-desktop'
import type { AiBrowserInfo } from './ai-protocol'

/** 桌面端口走宿主统一队列，保存仍由 coordinator 做版本校验和云同步调度。 */
const desktopPort: AiDesktopPort = {
  async load() {
    const state = await dispatch({ type: 'load', localOnly: true })
    return {
      key: state.key,
      version: state.document.version,
      snapshot: state.document.snapshot as AiDesktopSnapshot,
    }
  },
  async save(snapshot, key, version) {
    await dispatch({ type: 'save', key, version, desktop: snapshot })
  },
}

const pluginPort: AiPluginPort = {
  call: (params) => pluginService({ params }),
  /** 只允许删除本机草稿；已发布插件的服务端记录不会在这里被删除。 */
  async deleteLocalDraft(id) {
    return withStoreLock(async () => {
      const list = await readStore<unknown>('pluginDrafts')
      if (!Array.isArray(list)) return false
      const next = list.filter((item) => !(item && typeof item === 'object' && (item as { id?: string }).id === id))
      if (next.length === list.length) return false
      await writeStore('pluginDrafts', next)
      return true
    })
  },
}

export function createDefaultDeps(options: {
  mode: 'extension' | 'web'
  browser: AiBrowserInfo
  screenshot?: AiCommandDeps['screenshot']
  browserTools?: AiCommandDeps['browserTools']
  widgetRuntime?: AiCommandDeps['widgetRuntime']
}): AiCommandDeps {
  return {
    mode: options.mode,
    browser: options.browser,
    desktop: desktopPort,
    plugin: pluginPort,
    screenshot: options.screenshot,
    browserTools: options.browserTools,
    widgetRuntime: options.widgetRuntime,
  }
}
