import { matchRoutes } from 'react-router';
import { describe, expect, it } from 'vitest';

import { routes } from '@/app/routes/router';
import { parseNotification } from '@/services/notifications/notifications-service';

import { safeNotificationLink } from './notification-model';

/** The same check the notification centre applies: a registered route other than the catch-all. */
function isKnownPath(pathname: string): boolean {
  const last = matchRoutes(routes, pathname)?.at(-1);
  return last !== undefined && last.route.path !== '*';
}

describe('Level 2 invitation notification', () => {
  const raw = {
    id: 'n1',
    title: 'You have qualified for Level 2',
    message: 'Level 2 Advanced Exam on 15 Nov 2026, 9:00 AM – 12:00 PM.',
    category: 'EXAM_SCHEDULE',
    read: false,
    createdAt: '2026-11-01T09:00:00.000Z',
    link: '/app/student/level-2',
  };

  it('is shown with a working link to the Level 2 page', () => {
    const notification = parseNotification(raw);
    expect(notification?.title).toBe('You have qualified for Level 2');
    expect(safeNotificationLink(notification?.link ?? null, isKnownPath)).toBe(
      '/app/student/level-2',
    );
  });

  it('still shows a notification whose category is new to the browser, without a category', () => {
    const notification = parseNotification({ ...raw, category: 'LEVEL_ELIGIBILITY' });
    expect(notification).not.toBeNull();
    expect(notification?.category).toBeNull();
  });

  it('opens the exam page of a later level through its own link', () => {
    expect(
      safeNotificationLink('/app/student/exams/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', isKnownPath),
    ).toBe('/app/student/exams/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
  });

  it('never opens a link outside the app', () => {
    expect(safeNotificationLink('https://evil.example/level-2', isKnownPath)).toBeNull();
    expect(safeNotificationLink('//evil.example/level-2', isKnownPath)).toBeNull();
  });
});
