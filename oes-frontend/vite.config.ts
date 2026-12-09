/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    allowedHosts: true, // accept requests from the tunnel's domain
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: true },
      // The backend's local-only mock gateway route (dev test checkout); not under /api/v1.
      '/__dev': { target: 'http://localhost:8080', changeOrigin: true },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: { modules: { classNameStrategy: 'non-scoped' } },
    // Tests never call a real backend; this only satisfies env validation at import time.
    env: {
      VITE_API_BASE_URL: 'http://localhost/api/v1',
    },
  },
});
