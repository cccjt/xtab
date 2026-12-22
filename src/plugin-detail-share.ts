import { shareablePluginId } from '../native/script-share.js'
import type { ScriptLookupItem } from './plugin-page-lookup'

export interface SharedDetailIdentity {
  pluginId: string
  component: string
  storageComponent: string
  uid: string
  instanceId: string
  installed: boolean
}

/**
 * 分享详情页的身份：桌面已安装同一公开组件时沿用实例存储身份，
 * 未安装时使用 share-<pluginId> 隔离命名空间，保证配置、业务存储和页面通道稳定隔离。
 */
export function sharedDetailIdentity(pluginId: string, item?: ScriptLookupItem | null): SharedDetailIdentity {
  const id = shareablePluginId(pluginId)
  if (!id) throw Error('组件标识无效')
  const instanceId = typeof item?.id === 'string' ? item.id : ''
  const component = instanceId || 'share-' + id
  return {
    pluginId: id,
    component,
    storageComponent: instanceId ? (typeof item?.scriptStorageId === 'string' && item.scriptStorageId) || instanceId : component,
    uid: (typeof item?.config?.scriptUid === 'string' && item.config.scriptUid) || id,
    instanceId,
    installed: !!item,
  }
}

/** 整页详情布局：组件以 detail 视图运行并占满视口，不读取桌面卡片位置。 */
export function sharedDetailLayout(options: { size?: unknown; theme?: unknown; width: unknown; height: unknown }) {
  const raw = typeof options.size === 'string' ? options.size : ''
  const size = /^[1-9]\d{0,2}x[1-9]\d{0,2}$/.test(raw) ? raw : '2x2'
  const match = /^([1-9]\d{0,2})x([1-9]\d{0,2})$/.exec(size)!
  const rows = Number(match[1])
  const columns = Number(match[2])
  const width = Number.isFinite(Number(options.width)) ? Math.max(0, Number(options.width)) : 0
  const height = Number.isFinite(Number(options.height)) ? Math.max(0, Number(options.height)) : 0
  return {
    size,
    theme: options.theme === 'dark' ? 'dark' : 'light',
    rows,
    columns,
    renderedRows: rows,
    renderedColumns: columns,
    width,
    height,
    cell: 0,
    gap: 0,
    rowGap: 0,
    compressed: false,
    viewport: { width, height },
  }
}
