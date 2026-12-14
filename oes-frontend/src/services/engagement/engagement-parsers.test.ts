import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  DEFAULT_LIMITS,
  humanize,
  parseCampaign,
  parseCampaignDetail,
  parseCampaignOptions,
  parseCampaignPage,
  parseMetrics,
  parseNotificationPage,
  parseOpened,
  parsePreferences,
  parseReminders,
} from './engagement-parsers';
import {
  RAW_CAMPAIGN,
  RAW_EMPTY_METRICS,
  RAW_METRICS,
  RAW_NOTIFICATION,
  RAW_OPTIONS,
  RAW_PAUSED_CAMPAIGN,
  RAW_REMINDER,
  RAW_RUN,
} from './fixtures';

const wrap = (data: unknown, meta?: unknown) => ({ data, ...(meta ? { meta } : {}) });

describe('parseCampaign', () => {
  it('reads every documented field', () => {
    expect(parseCampaign(wrap(RAW_CAMPAIGN))).toMatchObject({
      id: RAW_CAMPAIGN.id,
      triggerType: 'UPCOMING_REATTEMPT',
      triggerConfig: { daysBefore: [30, 14, 7, 1], anchor: 'REGISTRATION_DEADLINE' },
      channels: ['EMAIL', 'IN_APP'],
      inApp: { title: 'Your next attempt is coming up' },
      cadence: { frequency: 'WEEKLY', maxMessagesPerPeriod: 3 },
      cooldownHours: 72,
      endDate: '2027-03-31',
      status: 'ACTIVE',
      version: 3,
      performance: { sent: 120, reRegistrationCompleted: 12 },
    });
  });

  it('accepts a missing end date, in-app text and performance', () => {
    const { performance: _performance, endDate: _endDate, ...rest } = RAW_PAUSED_CAMPAIGN;
    const campaign = parseCampaign(wrap(rest));
    expect(campaign.endDate).toBeNull();
    expect(campaign.inApp).toBeNull();
    expect(campaign.performance).toBeNull();
    expect(campaign.triggerConfig).toEqual({ inactiveDays: [7, 14] });
  });

  it('unwraps a campaign sent as { campaign }', () => {
    expect(parseCampaign(wrap({ campaign: RAW_CAMPAIGN })).id).toBe(RAW_CAMPAIGN.id);
  });

  it('treats an unknown status or trigger as a broken response', () => {
    expect(() => parseCampaign(wrap({ ...RAW_CAMPAIGN, status: 'RUNNING' }))).toThrow(ApiError);
    expect(() => parseCampaign(wrap({ ...RAW_CAMPAIGN, triggerType: 'WEEKLY_DIGEST' }))).toThrow(
      ApiError,
    );
    expect(() => parseCampaign(wrap({ ...RAW_CAMPAIGN, id: '' }))).toThrow(ApiError);
    expect(() => parseCampaign(wrap({ ...RAW_CAMPAIGN, version: 'x' }))).toThrow(ApiError);
  });

  it('does not pass on fields it does not know', () => {
    const campaign = parseCampaign(wrap({ ...RAW_CAMPAIGN, providerSecret: 'x', email: 'a@b.c' }));
    expect(JSON.stringify(campaign)).not.toContain('providerSecret');
    expect(JSON.stringify(campaign)).not.toContain('a@b.c');
  });
});

describe('parseCampaignDetail', () => {
  it('reads the campaign with its runs', () => {
    const detail = parseCampaignDetail(wrap({ ...RAW_CAMPAIGN, runs: [RAW_RUN] }));
    expect(detail.campaign.name).toBe('Reattempt countdown');
    expect(detail.runs).toEqual([
      expect.objectContaining({
        id: 'run-1',
        queuedCount: 30,
        failedCount: 1,
        status: 'COMPLETED',
      }),
    ]);
  });

  it('reads the { campaign, runs } shape and an absent run list', () => {
    expect(
      parseCampaignDetail(wrap({ campaign: RAW_CAMPAIGN, runs: [RAW_RUN] })).runs,
    ).toHaveLength(1);
    expect(parseCampaignDetail(wrap(RAW_CAMPAIGN)).runs).toEqual([]);
  });

  it('uses the run time as the id when the server sends none', () => {
    const { id: _id, ...run } = RAW_RUN;
    expect(parseCampaignDetail(wrap({ ...RAW_CAMPAIGN, runs: [run] })).runs[0]?.id).toBe(run.runAt);
  });
});

describe('parseCampaignPage', () => {
  it('reads the items with the pagination meta', () => {
    const page = parseCampaignPage(
      wrap([RAW_CAMPAIGN, RAW_PAUSED_CAMPAIGN], {
        pagination: { page: 2, pageSize: 20, totalItems: 22, totalPages: 2 },
      }),
    );
    expect(page.items).toHaveLength(2);
    expect(page).toMatchObject({ page: 2, pageSize: 20, totalItems: 22, totalPages: 2 });
  });

  it('derives the page numbers when the meta is missing', () => {
    const page = parseCampaignPage(wrap([RAW_CAMPAIGN]));
    expect(page).toMatchObject({ page: 1, totalItems: 1, totalPages: 1 });
  });

  it('rejects a list that is not an array', () => {
    expect(() => parseCampaignPage(wrap({}))).toThrow(ApiError);
  });
});

describe('parseCampaignOptions', () => {
  it('reads coded lists, plain codes, the defaults and the nested limits', () => {
    const options = parseCampaignOptions(wrap(RAW_OPTIONS));
    expect(options.triggerTypes).toHaveLength(5);
    expect(options.triggerTypes[2]).toMatchObject({
      code: 'UPCOMING_REATTEMPT',
      templateEvents: ['ENGAGEMENT_REATTEMPT_UPCOMING'],
      defaultConfig: { daysBefore: [30, 14, 7, 1], anchor: 'REGISTRATION_DEADLINE' },
    });
    expect(options.statuses[1]).toEqual({ code: 'ACTIVE', label: 'Active' });
    expect(options.templateEvents[0]).toEqual({
      code: 'ENGAGEMENT_NEW_MATERIAL',
      label: 'New material',
      triggerType: 'NEW_MATERIAL',
    });
    expect(options.defaults).toEqual({
      cadence: { frequency: 'WEEKLY', maxMessagesPerPeriod: 3 },
      cooldownHours: 72,
      maxMessagesPerStudentPerPeriod: 4,
      attributionDays: 14,
    });
    expect(options.limits.nameMax).toBe(120);
    expect(options.limits.daysBefore).toEqual({ min: 0, max: 365, maxItems: 10 });
    expect(options.limits.inactiveDays).toEqual({ min: 1, max: 365, maxItems: 5 });
    expect(options.limits.maxMessagesPerStudentMin).toBe(1);
    expect(options.timeZone).toBeNull();
  });

  it('fills the limits the server leaves out with the contract values', () => {
    const options = parseCampaignOptions(wrap({ ...RAW_OPTIONS, limits: { nameMax: 80 } }));
    expect(options.limits).toEqual({ ...DEFAULT_LIMITS, nameMax: 80 });
    const bare = parseCampaignOptions(wrap({ triggerTypes: [] }));
    expect(bare.limits).toEqual(DEFAULT_LIMITS);
    expect(bare.defaults).toBeNull();
  });

  it('reads a time zone when the server sends one', () => {
    expect(parseCampaignOptions(wrap({ ...RAW_OPTIONS, timeZone: 'Asia/Kolkata' })).timeZone).toBe(
      'Asia/Kolkata',
    );
  });

  it('reads the template events a trigger allows', () => {
    const options = parseCampaignOptions(
      wrap({
        triggerTypes: [{ code: 'NO_ACTIVITY', templateEvents: ['ENGAGEMENT_NO_ACTIVITY'] }],
      }),
    );
    expect(options.triggerTypes[0]).toMatchObject({
      label: 'No activity',
      templateEvents: ['ENGAGEMENT_NO_ACTIVITY'],
      defaultConfig: null,
    });
  });

  it('humanizes a code', () => {
    expect(humanize('ENGAGEMENT_REATTEMPT_UPCOMING')).toBe('Reattempt upcoming');
  });
});

describe('parseMetrics', () => {
  it('reads totals, channels, campaigns and days (ascending)', () => {
    const metrics = parseMetrics(RAW_METRICS);
    expect(metrics.totals).toMatchObject({ sent: 180, deliveryRate: 94.44, openRate: 47.06 });
    expect(metrics.byChannel.map((item) => item.channel)).toEqual(['EMAIL', 'IN_APP']);
    expect(metrics.byCampaign[0]).toMatchObject({ name: 'Reattempt countdown', sent: 120 });
    expect(metrics.byDay.map((item) => item.day)).toEqual(['2026-12-01', '2026-12-02']);
    expect(metrics.from).toBe('2026-12-01');
    expect(metrics.generatedAt).toBe('2026-12-14T08:00:00.000Z');
  });

  it('reads an all-zero answer', () => {
    const metrics = parseMetrics(RAW_EMPTY_METRICS);
    expect(metrics.totals.sent).toBe(0);
    expect(metrics.byDay).toEqual([]);
  });

  it('copies only counts and rates: personal fields never come through', () => {
    const metrics = parseMetrics({
      data: {
        ...RAW_METRICS.data,
        byCampaign: [
          { ...RAW_METRICS.data.byCampaign[0], studentEmail: 'a@b.c', providerMessageId: 'x' },
        ],
      },
    });
    expect(JSON.stringify(metrics)).not.toMatch(/a@b\.c|providerMessageId/);
  });

  it('rejects a malformed count or a missing totals object', () => {
    expect(() =>
      parseMetrics({
        data: { ...RAW_METRICS.data, totals: { ...RAW_METRICS.data.totals, sent: -1 } },
      }),
    ).toThrow(ApiError);
    expect(() => parseMetrics({ data: { byDay: [] } })).toThrow(ApiError);
  });
});

describe('parseNotificationPage', () => {
  it('reads the messages and the unread count from the meta', () => {
    const page = parseNotificationPage(
      wrap([RAW_NOTIFICATION], {
        unreadCount: 4,
        pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
      }),
    );
    expect(page.unreadCount).toBe(4);
    expect(page.items[0]).toMatchObject({
      id: 'n-1',
      channel: 'IN_APP',
      link: '/app/student/study-materials',
      openedAt: null,
    });
  });

  it('counts the unopened items when the server sends no unread count', () => {
    const opened = {
      ...RAW_NOTIFICATION,
      id: 'n-2',
      status: 'OPENED',
      openedAt: '2026-12-13T08:00:00.000Z',
    };
    expect(parseNotificationPage(wrap([RAW_NOTIFICATION, opened])).unreadCount).toBe(1);
  });

  it('rejects a message without an id or with an unreadable date', () => {
    expect(() => parseNotificationPage(wrap([{ ...RAW_NOTIFICATION, id: '' }]))).toThrow(ApiError);
    expect(() =>
      parseNotificationPage(wrap([{ ...RAW_NOTIFICATION, receivedAt: 'soon' }])),
    ).toThrow(ApiError);
  });
});

describe('student parsers', () => {
  it('reads the link of an opened message, or none', () => {
    expect(parseOpened(wrap({ link: '/app/practice' })).link).toBe('/app/practice');
    expect(parseOpened(wrap({ link: null })).link).toBeNull();
  });

  it('reads the three preference switches and requires all of them', () => {
    expect(parsePreferences(wrap({ email: true, sms: false, inApp: true }))).toEqual({
      email: true,
      sms: false,
      inApp: true,
    });
    expect(() => parsePreferences(wrap({ email: true, sms: false }))).toThrow(ApiError);
  });

  it('reads the reminders as returned, in the same order', () => {
    const later = { ...RAW_REMINDER, dueOn: '2027-01-20', daysBefore: 7, status: 'SENT' };
    const list = parseReminders(wrap([RAW_REMINDER, later]));
    expect(list.map((item) => item.dueOn)).toEqual(['2027-01-05', '2027-01-20']);
    expect(list[1]?.status).toBe('SENT');
    expect(parseReminders(wrap({ reminders: [RAW_REMINDER] }))).toHaveLength(1);
    expect(parseReminders(wrap([]))).toEqual([]);
  });

  it('rejects a reminder with an unknown status', () => {
    expect(() => parseReminders(wrap([{ ...RAW_REMINDER, status: 'LATER' }]))).toThrow(ApiError);
  });
});
