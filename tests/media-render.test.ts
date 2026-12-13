import { expect, it } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import DesktopSearchList from '../src/desktop/DesktopSearchList.vue'

it('搜索渲染保留无图片的文字图标与组件，不因新增素材解析而中断', async () => {
  const html = await renderToString(
    createSSRApp(DesktopSearchList, {
      entries: [
        { id: 'text', type: 'text', name: '文字网址', iconText: '文' },
        { id: 'component', type: 'component', name: '天气组件' },
        { id: 'image', type: 'icon', name: '默认图片', src: '/media/catalog/001.png' },
      ],
    }),
  )
  expect(html).toContain('文字网址')
  expect(html).toContain('天气组件')
  expect(html).toContain('src="/media/catalog/001.png"')
})
