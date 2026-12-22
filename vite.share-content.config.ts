import { defineConfig } from 'vite'

// 官网分享详情接管脚本：输出 IIFE 经典脚本，在官网页面文档开始时通知后台切换到扩展详情页。
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'chrome120',
    lib: {
      entry: 'src/content/share-takeover.ts',
      formats: ['iife'],
      name: 'xTabShareTakeover',
      fileName: () => 'content/share-takeover.js',
    },
  },
})
