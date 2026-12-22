import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { referencePreview } from './tools/reference-preview.mjs'
// 扩展后台需要固定文件名，页面共享代码随 Vite 打包到本地。
export default defineConfig(({ mode }) => ({
  plugins: [vue(), ...(mode === 'reference' ? [referencePreview()] : [])],
  base: './',
  define: { __XTAB_BUILD__: JSON.stringify(Date.now().toString(36)) },
  // 仅发现正式测试，避免 artifacts 中的历史验证副本污染默认测试结果。
  test: { setupFiles: ['tests/setup.ts'], include: ['tests/**/*.test.ts', 'src/**/*.test.ts'] },
  build: {
    rollupOptions: {
      input: {
        newtab: 'newtab.html',
        popup: 'popup.html',
        plugin: 'plugin.html',
        app: 'app.html',
        aggregate: 'aggregate.html',
        offscreen: 'offscreen.html',
        background: 'src/background.ts',
      },
      output: { entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js') },
    },
  },
}))
