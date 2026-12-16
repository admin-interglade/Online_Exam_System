/// <reference types="vitest/config" />
import { sentryVitePlugin } from '@sentry/vite-plugin';
import react from '@vitejs/plugin-react';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig, type PluginOption } from 'vite';

/** Removes every `.map` file under `dir`: source maps must never be served by the CDN. */
function deleteSourceMaps(dir: string): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) deleteSourceMaps(path);
    else if (entry.endsWith('.map')) rmSync(path);
  }
}

/**
 * Production builds generate HIDDEN source maps (no `sourceMappingURL` in the bundles). With
 * SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT the Sentry plugin uploads them for the release
 * (`VITE_RELEASE`) and deletes them from dist; without them they are deleted anyway, so a public
 * build never ships readable source (backend docs/error-tracking-api.md decision 9).
 */
function errorTrackingPlugins(production: boolean): PluginOption[] {
  if (!production) return [];
  const token = process.env.SENTRY_AUTH_TOKEN?.trim();
  const org = process.env.SENTRY_ORG?.trim();
  const project = process.env.SENTRY_PROJECT?.trim();
  const release = process.env.VITE_RELEASE?.trim();
  if (token && org && project) {
    return [
      sentryVitePlugin({
        authToken: token,
        org,
        project,
        ...(release ? { release: { name: release } } : {}),
        sourcemaps: { delete: true },
        telemetry: false,
      }),
    ];
  }
  return [
    {
      name: 'oes-delete-source-maps',
      apply: 'build',
      closeBundle: { order: 'post', handler: () => deleteSourceMaps('dist') },
    },
  ];
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), ...errorTrackingPlugins(mode === 'production')],
  build: {
    sourcemap: mode === 'production' ? ('hidden' as const) : false,
    // Keep in step with `browserslist` in package.json (docs/browser-support.md).
    target: ['chrome111', 'edge111', 'firefox115', 'safari16.4'],
  },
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
}));
