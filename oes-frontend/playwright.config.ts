import { defineConfig, devices } from '@playwright/test';

/**
 * Cross-browser smoke suite (docs/browser-support.md). Runs against the production build served
 * by `vite preview`; the backend is mocked at the network layer, so no API or database is needed.
 *
 *   npm run test:browsers:install   # once: downloads Chromium, Firefox and WebKit
 *   npm run build && npm run test:browsers
 *
 * The projects below are the Tier 1 matrix. Add a project here and a row to the matrix together.
 */
const PORT = 4173;

export default defineConfig({
  testDir: './e2e/cross-browser',
  testMatch: '**/*.pw.ts',
  outputDir: './test-results/cross-browser',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'mobile-chrome', use: { ...devices['Pixel 7'] } },
    { name: 'mobile-safari', use: { ...devices['iPhone 14'] } },
  ],
  webServer: {
    command: `npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
