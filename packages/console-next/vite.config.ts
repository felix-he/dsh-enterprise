import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/console/', // 静态托管前缀对齐（@fastify/static 挂 /console/）：产物资源引用须为前缀相对
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    proxy: {
      // 开发期 API / 升级源 / 桌面下载代理到控制面 server（生产由 server 静态托管本包产物，同源）
      '/api': 'http://127.0.0.1:3000',
      '/updates': 'http://127.0.0.1:3000',
      '/downloads': 'http://127.0.0.1:3000',
    },
  },
});
