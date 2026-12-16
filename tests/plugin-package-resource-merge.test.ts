import { afterEach, expect, it, vi } from 'vitest'
import { buildPluginPackageZip } from '../src/desktop/plugin-package-export'
import { resolvePluginSource, setPluginResourceProvider } from '../native/plugin-package-store.js'

afterEach(() => {
  setPluginResourceProvider(null)
  vi.unstubAllGlobals()
})

it('保存说明截图不会遮蔽原组件包的图标，本机同名资源仍能覆盖', async () => {
  const buffer = buildPluginPackageZip([
    { path: 'main.js', content: 'GM_setHtml("ok")' },
    { path: 'assets/logo.png', content: 'old-icon' },
    { path: 'assets/cover.png', content: 'old-cover' },
  ])
  const record = { blob: new Blob([buffer]), entry: 'main.js', digest: 'resource-merge', savedAt: 1 }
  vi.stubGlobal('indexedDB', {
    open: () => {
      const request: any = {
        result: {
          transaction: () => ({
            objectStore: () => ({
              get: () => {
                const read: any = { result: record }
                queueMicrotask(() => read.onsuccess?.())
                return read
              },
            }),
          }),
        },
      }
      queueMicrotask(() => request.onsuccess?.())
      return request
    },
  })
  setPluginResourceProvider(
    async () =>
      new Map([
        ['assets/introduction.png', new TextEncoder().encode('screenshot')],
        ['assets/cover.png', new TextEncoder().encode('new-cover')],
      ]),
  )
  const result = await resolvePluginSource(
    'merge',
    'const logo="assets/logo.png", cover="assets/cover.png", shot="assets/introduction.png"',
  )
  expect(result.code).toContain('data:image/png;base64,' + btoa('old-icon'))
  expect(result.code).toContain('data:image/png;base64,' + btoa('new-cover'))
  expect(result.code).toContain('data:image/png;base64,' + btoa('screenshot'))
})
