import { expect, type Page, test } from '@playwright/test';

/**
 * Cross-browser smoke checks. Deliberately small: they prove that each supported engine can
 * boot the bundle, route, render CSS and talk to the API with credentials. Feature behaviour is
 * covered by the Vitest suites.
 */

/** Public routes that need no session (features/public-site). */
const PUBLIC_ROUTES = ['/faq', '/exam-rules', '/terms', '/privacy-policy'] as const;

/** Every API call is answered by a stub: these tests must never reach a real backend. */
async function stubApi(page: Page): Promise<void> {
  await page.route('**/api/**', (route) =>
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'Not signed in' } }),
    }),
  );
}

function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

test.describe('boots and renders', () => {
  for (const route of PUBLIC_ROUTES) {
    test(`${route} renders without script errors`, async ({ page }) => {
      await stubApi(page);
      const errors = collectPageErrors(page);
      const response = await page.goto(route);
      expect(response?.ok()).toBe(true);
      await expect(page.locator('h1').first()).toBeVisible();
      expect(errors).toEqual([]);
    });
  }

  test('an unknown route does not blank the page', async ({ page }) => {
    await stubApi(page);
    await page.goto('/no-such-page');
    await expect(page.locator('body')).not.toBeEmpty();
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  });
});

test.describe('platform features the app depends on', () => {
  test('exposes the APIs the bundle assumes', async ({ page }) => {
    await stubApi(page);
    await page.goto('/faq');
    const support = await page.evaluate(() => ({
      structuredClone: typeof structuredClone === 'function',
      randomUUID: typeof crypto.randomUUID === 'function',
      indexedDB: typeof indexedDB !== 'undefined',
      abortSignalTimeout: typeof AbortSignal.timeout === 'function',
      containerQueries: CSS.supports('container-type: inline-size'),
      hasSelector: CSS.supports('selector(:has(*))'),
      colorMix: CSS.supports('color: color-mix(in srgb, red, blue)'),
    }));
    expect(support).toEqual({
      structuredClone: true,
      randomUUID: true,
      indexedDB: true,
      abortSignalTimeout: true,
      containerQueries: true,
      hasSelector: true,
      colorMix: true,
    });
  });

  test('storage persists within a session', async ({ page }) => {
    await stubApi(page);
    await page.goto('/faq');
    const value = await page.evaluate(() => {
      sessionStorage.setItem('oes-probe', '1');
      return sessionStorage.getItem('oes-probe');
    });
    expect(value).toBe('1');
  });
});

test.describe('API access', () => {
  test('adds the correlation header to every API call', async ({ page }) => {
    const missing: string[] = [];
    let calls = 0;
    await page.route('**/api/**', async (route) => {
      calls += 1;
      if (!('x-correlation-id' in route.request().headers())) missing.push(route.request().url());
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'Not signed in' } }),
      });
    });
    await page.goto('/login');
    await expect(page.locator('form, h1').first()).toBeVisible();
    // The session probe on boot is an API call; if the app made none, the check proves nothing.
    expect(calls).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});
