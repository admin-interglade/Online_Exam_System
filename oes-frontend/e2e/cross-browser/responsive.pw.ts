import { expect, test } from '@playwright/test';

import {
  ADMIN_ROUTES,
  LANDSCAPE,
  measureOverflow,
  type Persona,
  PUBLIC_ROUTES,
  stubApi,
  STUDENT_ROUTES,
  WIDTHS,
} from './responsive-support';

/**
 * Responsive layout audit (docs/responsive-design.md). For every route it loads the page once,
 * then resizes through every supported width and orientation and asserts there is no horizontal
 * scrolling and that the page still has a main landmark. It runs on desktop engines only: the
 * mobile projects have fixed viewports and are covered by the touch-target test below.
 */
const GROUPS: ReadonlyArray<{ name: string; persona: Persona | null; routes: readonly string[] }> =
  [
    { name: 'public', persona: null, routes: PUBLIC_ROUTES },
    { name: 'student', persona: 'student', routes: STUDENT_ROUTES },
    { name: 'admin', persona: 'admin', routes: ADMIN_ROUTES },
  ];

for (const group of GROUPS) {
  test.describe(`${group.name} pages fit every viewport`, () => {
    test.skip(({ isMobile }) => isMobile, 'viewport is driven by the test, not the device');

    for (const route of group.routes) {
      test(route, async ({ page }) => {
        await stubApi(page, group.persona);
        await page.goto(route);
        await page.waitForLoadState('networkidle');
        const failures: string[] = [];
        const sizes = [...WIDTHS.map((width) => ({ width, height: 800 })), ...LANDSCAPE];
        for (const size of sizes) {
          await page.setViewportSize(size);
          const { pageOverflow, offenders } = await measureOverflow(page);
          if (pageOverflow > 1) {
            failures.push(
              `${size.width}x${size.height}: ${pageOverflow}px too wide; ${offenders.join(', ')}`,
            );
          }
        }
        expect(failures, `horizontal overflow on ${route}`).toEqual([]);
        await expect(page.locator('main, [role="main"]').first()).toBeAttached();
      });
    }
  });
}

test.describe('state survives a resize', () => {
  test.skip(({ isMobile }) => isMobile, 'viewport is driven by the test');

  test('text typed in the login form is kept across breakpoints and rotation', async ({ page }) => {
    await stubApi(page, null);
    await page.goto('/login');
    const field = page
      .locator('input[type="text"], input[type="email"], input:not([type])')
      .first();
    await field.fill('student@example.org');
    for (const size of [
      { width: 320, height: 640 },
      { width: 768, height: 1024 },
      { width: 1440, height: 900 },
      { width: 640, height: 320 },
    ]) {
      await page.setViewportSize(size);
      await expect(field).toHaveValue('student@example.org');
    }
  });
});

test.describe('touch targets on small screens', () => {
  test('primary controls are at least 24x24 CSS px (WCAG 2.2 AA 2.5.8)', async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, 'touch device projects only');
    for (const route of ['/login', '/register']) {
      await stubApi(page, null);
      await page.goto(route);
      await page.waitForLoadState('networkidle');
      const small = await page.evaluate(() => {
        const bad: string[] = [];
        for (const el of document.querySelectorAll('button, [role="button"], input, select')) {
          if (el instanceof HTMLInputElement && el.type === 'hidden') continue;
          const box = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          if (box.width === 0 || style.visibility === 'hidden') continue;
          if (box.width < 24 || box.height < 24) {
            bad.push(
              `${el.tagName.toLowerCase()} ${Math.round(box.width)}x${Math.round(box.height)}`,
            );
          }
        }
        return bad;
      });
      expect(small, `controls under 24px on ${route}`).toEqual([]);
    }
  });
});

test.describe('navigation adapts', () => {
  test.skip(({ isMobile }) => isMobile, 'viewport is driven by the test');

  test('phone: the menu button opens a drawer that Escape closes; laptop: sidebar is always shown', async ({
    page,
  }) => {
    await stubApi(page, 'admin');
    await page.setViewportSize({ width: 375, height: 700 });
    await page.goto('/app/dashboard');
    await expect(page.getByRole('complementary', { name: 'Sidebar' })).toHaveCount(0);
    const menu = page.getByRole('button', { name: /menu|navigation/i }).first();
    await menu.click();
    const drawer = page.getByRole('dialog', { name: 'Navigation' });
    await expect(drawer).toBeVisible();
    // The drawer slides in; wait for it to settle inside the viewport.
    await expect
      .poll(async () => {
        const box = await drawer.boundingBox();
        return box !== null && box.x >= 0 && box.x + box.width <= 375;
      })
      .toBe(true);
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByRole('complementary', { name: 'Sidebar' })).toBeVisible();
  });
});
