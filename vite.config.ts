import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
// 扩展后台需要固定文件名，页面共享代码随 Vite 打包到本地。
export default defineConfig({plugins:[vue()],base:'./',build:{rollupOptions:{input:{newtab:'newtab.html',popup:'popup.html',background:'src/background.ts'},output:{entryFileNames:chunk=>chunk.name==='background'?'background.js':'assets/[name]-[hash].js'}}}});
