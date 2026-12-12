import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { referencePreview } from './tools/reference-preview.mjs'
// 扩展后台需要固定文件名，页面共享代码随 Vite 打包到本地。
export default defineConfig(({ mode }) => ({
  plugins: [vue(), ...(mode === 'reference' ? [referencePreview()] : [])],
  base: './',
  define: { __XTAB_BUILD__: JSON.stringify(Date.now().toString(36)) },
  test: { setupFiles: ['tests/setup.ts'] },
  build: {
    rollupOptions: {
      input: { newtab: 'newtab.html', popup: 'popup.html', plugin: 'plugin.html', background: 'src/background.ts' },
      output: { entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js') },
    },
  },
}))
