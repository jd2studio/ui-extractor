import { defineConfig } from 'vite';

export default defineConfig({
  build: { outDir: 'dist', emptyOutDir: true },
  server: { proxy: { '/api': 'http://localhost:3000', '/preview': 'http://localhost:3000', '/health': 'http://localhost:3000' } }
});
