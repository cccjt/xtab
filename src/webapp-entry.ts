/** 静态 Web 应用桌面入口与整页地址的共享判断，供桌面、组件列表和应用页复用。 */

export interface WebAppEntryLike {
  id?: string
  type?: string
  component?: string
  name?: string
  config?: {
    webApp?: boolean
    scriptUid?: string
    pluginId?: string
  }
}

export function isWebAppEntry(entry: unknown): boolean {
  const value = entry as WebAppEntryLike | null | undefined
  return value?.type === 'component' && value?.component === 'xtabScript' && value?.config?.webApp === true
}

/** 组件标识与桌面实例标识沿用现有安全字符集，避免把任意 URL 参数带入应用页。 */
export function validWebAppId(value: unknown): string {
  const text = String(value ?? '').trim()
  return /^[A-Za-z0-9_-]{1,64}$/.test(text) ? text : ''
}

/** 生成应用整页地址；扩展页面与网页版使用同一套查询参数。 */
export function webAppPageUrl(base: string, instanceId = '', uid = ''): string {
  const instance = validWebAppId(instanceId)
  const component = validWebAppId(uid)
  try {
    const url = new URL(base)
    if (instance) url.searchParams.set('i', instance)
    if (component) url.searchParams.set('u', component)
    return url.href
  } catch {
    const separator = base.includes('?') ? '&' : '?'
    const parts = [instance ? 'i=' + encodeURIComponent(instance) : '', component ? 'u=' + encodeURIComponent(component) : ''].filter(
      Boolean,
    )
    return base + (parts.length ? separator + parts.join('&') : '')
  }
}

export function parseWebAppPageParams(href: string): { instanceId: string; uid: string } {
  try {
    const url = new URL(href)
    return {
      instanceId: validWebAppId(url.searchParams.get('i')),
      uid: validWebAppId(url.searchParams.get('u')),
    }
  } catch {
    return { instanceId: '', uid: '' }
  }
}
