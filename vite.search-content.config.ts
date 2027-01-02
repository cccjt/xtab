import { defineConfig } from 'vite'

// 搜索结果增强内容脚本：与其他内容脚本一样输出为 IIFE 经典脚本，避免模块加载与页面 CSP 冲突。
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'chrome120',
    lib: {
      entry: 'src/search-enhance/content.ts',
      formats: ['iife'],
      name: 'xTabSearchEnhance',
      fileName: () => 'content/search-enhance.js',
    },
  },
})
