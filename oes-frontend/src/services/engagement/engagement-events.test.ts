import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { http } from '@/services/api/api-client';

import {
  buildEventBody,
  clearEngagementContext,
  CONTEXT_TTL_MS,
  DEDUPE_WINDOW_MS,
  rememberEngagementContext,
  reportEngagementEvent,
  reportNotificationDisplayed,
} from './engagement-events';

beforeEach(() => {
  clearEngagementContext();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('buildEventBody', () => {
  it('does not report material or practice events without an opened message', () => {
    expect(buildEventBody({ eventType: 'MATERIAL_VIEWED', materialId: 'm1' })).toBeNull();
    expect(buildEventBody({ eventType: 'MATERIAL_DOWNLOADED', materialId: 'm1' })).toBeNull();
    expect(buildEventBody({ eventType: 'PRACTICE_STARTED' })).toBeNull();
  });

  it('attaches the opened message to material and practice events', () => {
    rememberEngagementContext({ campaignId: 'c1', notificationId: 'n1' }, 1_000);
    expect(buildEventBody({ eventType: 'MATERIAL_VIEWED', materialId: 'm1' }, 2_000)).toEqual({
      eventType: 'MATERIAL_VIEWED',
      materialId: 'm1',
      notificationId: 'n1',
      campaignId: 'c1',
    });
    expect(
      buildEventBody({ eventType: 'PRACTICE_STARTED', practiceTestId: 'p1' }, 2_000),
    ).toMatchObject({
      practiceTestId: 'p1',
      notificationId: 'n1',
    });
  });

  it('forgets the message after the context expires', () => {
    rememberEngagementContext({ campaignId: 'c1', notificationId: 'n1' }, 0);
    expect(
      buildEventBody({ eventType: 'MATERIAL_VIEWED', materialId: 'm1' }, CONTEXT_TTL_MS + 1),
    ).toBeNull();
  });

  it('drops a repeat of the same event inside the window only', () => {
    const event = { eventType: 'NOTIFICATION_DISPLAYED', notificationId: 'n1' } as const;
    expect(buildEventBody(event, 0)).not.toBeNull();
    expect(buildEventBody(event, DEDUPE_WINDOW_MS - 1)).toBeNull();
    expect(buildEventBody(event, DEDUPE_WINDOW_MS + 1)).not.toBeNull();
  });
});

describe('reportEngagementEvent', () => {
  it('posts the event and swallows a failure', async () => {
    const post = vi.spyOn(http, 'post').mockRejectedValue(new Error('network'));
    expect(() => {
      reportEngagementEvent({ eventType: 'NOTIFICATION_OPENED', notificationId: 'n1' });
    }).not.toThrow();
    expect(post).toHaveBeenCalledWith(expect.stringContaining('/student/engagement/events'), {
      eventType: 'NOTIFICATION_OPENED',
      notificationId: 'n1',
    });
    await Promise.resolve();
  });

  it('sends nothing for an event that needs a message when there is none', () => {
    const post = vi.spyOn(http, 'post').mockResolvedValue(undefined);
    reportEngagementEvent({ eventType: 'MATERIAL_VIEWED', materialId: 'm1' });
    expect(post).not.toHaveBeenCalled();
  });

  it('reports a displayed message once', () => {
    const post = vi.spyOn(http, 'post').mockResolvedValue(undefined);
    reportNotificationDisplayed('n9', 'c1');
    reportNotificationDisplayed('n9', 'c1');
    expect(post).toHaveBeenCalledTimes(1);
  });
});
