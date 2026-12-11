import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const { PORT } = loadEnv(mode, resolve(import.meta.dirname, '../..'), '');
  return {
    plugins: [react()],
    server: { port: 5173, strictPort: true, proxy: { '/api': `http://localhost:${process.env.PORT ?? PORT ?? 3000}` } },
  };
});
