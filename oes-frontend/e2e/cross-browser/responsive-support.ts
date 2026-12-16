import { type Page } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Viewport widths from the responsive policy (docs/responsive-design.md): 320 is the minimum,
 * and each boundary is tested on both sides (374/375, 767/768, 1023/1024, 1439/1440).
 */
export const WIDTHS = [320, 360, 374, 375, 414, 767, 768, 820, 1023, 1024, 1280, 1439, 1440, 1920];

/** Landscape phones and tablets: orientation changes must not break a layout either. */
export const LANDSCAPE = [
  { width: 568, height: 320 },
  { width: 812, height: 375 },
  { width: 1024, height: 768 },
  { width: 1180, height: 820 },
];

export const PUBLIC_ROUTES = [
  '/',
  '/about',
  '/exam-levels',
  '/eligibility',
  '/exam-calendar',
  '/faq',
  '/exam-rules',
  '/contact',
  '/terms',
  '/privacy-policy',
  '/refund-policy',
  '/login',
  '/register',
  '/forgot-password',
  '/no-such-page',
] as const;

export const STUDENT_ROUTES = [
  '/app/dashboard',
  '/app/student/profile',
  '/app/student/my-exams',
  '/app/student/exam-events',
  '/app/student/exam-history',
  '/app/student/results',
  '/app/student/leaderboard',
  '/app/student/payments',
  '/app/student/study-materials',
  '/app/student/certificates',
  '/app/practice',
  '/app/account/security',
] as const;

export const ADMIN_ROUTES = [
  '/app/dashboard',
  '/app/exam-scheduling',
  '/app/exam-templates',
  '/app/question-bank',
  '/app/students',
  '/app/schools',
  '/app/school-admins',
  '/app/payments/manage',
  '/app/payments/fees',
  '/app/payments/coupons',
  '/app/registrations',
  '/app/reports/revenue',
  '/app/settings',
  '/app/admin/support',
  '/app/admin/operations',
  '/app/broadcasts',
  '/app/certificates',
  '/app/student-categories',
] as const;

/** Every `resource:action` string the app checks, read from the source so the list never drifts. */
function allPermissions(): string[] {
  const found = new Set<string>();
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) {
        for (const match of readFileSync(path, 'utf8').matchAll(/'([a-z0-9-]+:[a-z-]+)'/g)) {
          if (match[1]) found.add(match[1]);
        }
      }
    }
  };
  walk(join(process.cwd(), 'src'));
  return [...found];
}

export type Persona = 'student' | 'admin';

/**
 * Stubs the whole API: the session answers for the persona, every other call gets an empty
 * success body. Pages therefore render their layout and their empty states; real data is
 * covered by the Vitest suites. No backend or database is used.
 */
export async function stubApi(page: Page, persona: Persona | null): Promise<void> {
  const permissions = allPermissions();
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname.endsWith('/auth/me')) {
      if (persona === null) {
        return json(401, { error: { code: 'UNAUTHENTICATED', message: 'Not signed in' } });
      }
      const role = persona === 'student' ? 'STUDENT' : 'PORTAL_ADMIN';
      return json(200, {
        data: {
          user: {
            id: `user-${persona}`,
            displayName: persona === 'student' ? 'Asha Student' : 'Priya Admin',
            roles: [role],
            permissions,
          },
          dashboard: role,
        },
      });
    }
    return json(200, {
      data: [],
      meta: { pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 } },
    });
  });
}

export interface Overflow {
  readonly pageOverflow: number;
  readonly offenders: string[];
}

/**
 * Horizontal overflow of the page, and the elements that cause it. An element inside its own
 * horizontal scroller (a table wrapper, a code block) is allowed to be wide: scrolling there is
 * the documented pattern, so only elements that stick out of the *page* are reported.
 */
export function measureOverflow(page: Page): Promise<Overflow> {
  return page.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    const pageOverflow = document.documentElement.scrollWidth - viewport;
    const scrolls = (el: Element): boolean => {
      const { overflowX } = getComputedStyle(el);
      return overflowX === 'auto' || overflowX === 'scroll' || overflowX === 'hidden';
    };
    const offenders: string[] = [];
    if (pageOverflow > 1) {
      for (const el of document.body.querySelectorAll('*')) {
        const box = el.getBoundingClientRect();
        if (box.width === 0 || box.right <= viewport + 1) continue;
        let clipped = false;
        for (let parent = el.parentElement; parent; parent = parent.parentElement) {
          if (scrolls(parent)) {
            clipped = true;
            break;
          }
        }
        if (clipped) continue;
        const name = `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${
          typeof el.className === 'string' && el.className
            ? `.${el.className.split(/\s+/).slice(0, 2).join('.')}`
            : ''
        }`;
        offenders.push(`${name} (right=${Math.round(box.right)})`);
        if (offenders.length >= 5) break;
      }
    }
    return { pageOverflow, offenders };
  });
}
