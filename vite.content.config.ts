import { defineConfig } from 'vite'

// 内容脚本必须是经典脚本：单独用 IIFE 输出，避免和页面或扩展模块互相影响。
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'chrome120',
    lib: {
      entry: 'src/content/page-ball.ts',
      formats: ['iife'],
      name: 'xTabPageBall',
      fileName: () => 'content/page-ball.js',
    },
  },
})
