import type { TrustedKey } from './types'

// 正式启用需同时审核发布公钥、CDN 配置与扩展 host/connect 权限。
export const UPDATE_INDEX_URL = 'https://xtab.ycwlsoft.com/component-updates/v1/stable/index.json'
export const COMPONENT_ASSET_ROOT = 'https://xtab.ycwlsoft.com/component-assets/v1/'
export const UPDATE_KEYS: TrustedKey[] = []
export const HOST_COMPONENT_SDK = 1
export const MAX_INDEX_BYTES = 256 * 1024
