import { describe, expect, it } from 'vitest';

import {
  aggregateMetrics,
  type DailyRow,
} from '../../src/modules/engagement/engagement.metrics.js';
import {
  activationIssue,
  addDays,
  anchorInstant,
  campaignTextIssue,
  canonicalTriggerConfig,
  channelAllowed,
  channelRates,
  cleanMetadata,
  cooldownActive,
  daysBetween,
  daysUntil,
  DEFAULT_ENGAGEMENT_PREFERENCES,
  idempotencyKey,
  isClientEventType,
  linkFor,
  mapEmailStatus,
  mapMessageStatus,
  mergeStatus,
  offsetToSend,
  periodStart,
  rate,
  reminderStepDue,
  sendBlocker,
  sentOffsets,
  sentSteps,
  startOfDayInZone,
  statusChangeAllowed,
  validateCampaign,
  withinCampaignWindow,
} from '../../src/modules/engagement/engagement.rules.js';

const ZONE = 'Asia/Kolkata';

function base(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Week before the exam',
    description: 'A short nudge.',
    target: { studentStatus: 'LEVEL_1_NOT_QUALIFIED' as const, categoryIds: [], schoolIds: [] },
    triggerType: 'UPCOMING_REATTEMPT' as const,
    triggerConfig: { daysBefore: [1, 7, 3] },
    channels: ['SMS', 'EMAIL'] as ('EMAIL' | 'SMS' | 'IN_APP')[],
    cadence: { frequency: 'WEEKLY' as const, maxMessagesPerPeriod: 3 },
    cooldownHours: 72,
    maxMessagesPerStudentPerPeriod: 4,
    attributionDays: 14,
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    ...overrides,
  };
}

describe('campaign validation', () => {
  it('canonicalises a valid campaign', () => {
    const { campaign, issues } = validateCampaign(base());
    expect(issues).toEqual([]);
    expect(campaign?.triggerConfig.daysBefore).toEqual([7, 3, 1]);
    expect(campaign?.triggerConfig.anchor).toBe('REGISTRATION_DEADLINE');
    expect(campaign?.channels).toEqual(['EMAIL', 'SMS']);
    expect(campaign?.templateEvent).toBe('ENGAGEMENT_REATTEMPT_UPCOMING');
  });

  it('rejects a template event of another trigger and unknown config keys', () => {
    const wrongEvent = validateCampaign(base({ templateEvent: 'ENGAGEMENT_NEW_MATERIAL' }));
    expect(wrongEvent.issues.map((issue) => issue.field)).toContain('templateEvent');
    const wrongKey = canonicalTriggerConfig('NEW_MATERIAL', { inactiveDays: [3] });
    expect(wrongKey.issues[0]?.field).toBe('triggerConfig.inactiveDays');
  });

  it('checks the lists of days', () => {
    expect(canonicalTriggerConfig('NO_ACTIVITY', {}).issues).toHaveLength(1);
    expect(canonicalTriggerConfig('NO_ACTIVITY', { inactiveDays: [3, 3] }).issues).toHaveLength(1);
    expect(canonicalTriggerConfig('NO_ACTIVITY', { inactiveDays: [0] }).issues).toHaveLength(1);
    expect(
      canonicalTriggerConfig('NO_ACTIVITY', { inactiveDays: [14, 3] }).config.inactiveDays,
    ).toEqual([3, 14]);
    expect(canonicalTriggerConfig('NEW_MATERIAL', {}).config.lookbackHours).toBe(24);
    expect(canonicalTriggerConfig('NEW_MATERIAL', { lookbackHours: 9999 }).issues).toHaveLength(1);
  });

  it('requires in-app text only for the in-app channel', () => {
    expect(validateCampaign(base({ channels: ['IN_APP'] })).issues.map((i) => i.field)).toEqual([
      'inApp.title',
      'inApp.message',
    ]);
    const ok = validateCampaign(
      base({ channels: ['IN_APP'], inApp: { title: ' Hello  ', message: 'Come   back' } }),
    );
    expect(ok.campaign?.inApp).toEqual({ title: 'Hello', message: 'Come back' });
  });

  it('refuses markup, control characters, links, bad dates and empty channels', () => {
    expect(campaignTextIssue('plain text')).toBeNull();
    expect(campaignTextIssue('<b>bold</b>')).not.toBeNull();
    expect(campaignTextIssue('see https://x.example')).not.toBeNull();
    expect(campaignTextIssue('bell\u0007')).not.toBeNull();
    expect(validateCampaign(base({ name: '<script>' })).campaign).toBeNull();
    expect(validateCampaign(base({ startDate: '2026-02-30' })).issues[0]?.field).toBe('startDate');
    expect(validateCampaign(base({ endDate: '2026-11-30' })).issues[0]?.field).toBe('endDate');
    expect(validateCampaign(base({ channels: [] })).issues[0]?.field).toBe('channels');
    expect(validateCampaign(base({ cooldownHours: 0 })).issues[0]?.field).toBe('cooldownHours');
    expect(validateCampaign(base({ attributionDays: 99 })).issues[0]?.field).toBe(
      'attributionDays',
    );
  });

  it('activation and status rules', () => {
    const { campaign } = validateCampaign(base());
    if (!campaign) throw new Error('expected a valid campaign');
    expect(activationIssue(campaign, '2026-12-10')).toBeNull();
    expect(activationIssue(campaign, '2027-01-01')).toMatch(/end date/i);
    expect(statusChangeAllowed('DRAFT', 'PAUSED')).toBe(false);
    expect(statusChangeAllowed('ACTIVE', 'PAUSED')).toBe(true);
    expect(statusChangeAllowed('ENDED', 'ACTIVE')).toBe(true);
    expect(withinCampaignWindow('2026-12-10', '2026-12-10', '2026-12-10')).toBe(true);
    expect(withinCampaignWindow('2026-12-11', '2026-12-10', '2026-12-10')).toBe(false);
  });
});

describe('calendar helpers', () => {
  it('counts days and shifts them', () => {
    expect(daysBetween('2026-12-01', '2026-12-10')).toBe(9);
    expect(daysBetween('2026-12-10', '2026-12-01')).toBe(-9);
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
  });

  it('starts a day in the organization time zone', () => {
    expect(startOfDayInZone('2026-12-10', ZONE).toISOString()).toBe('2026-12-09T18:30:00.000Z');
    expect(startOfDayInZone('2026-12-10', 'UTC').toISOString()).toBe('2026-12-10T00:00:00.000Z');
  });

  it('counts days until a date by calendar day, not by 24 hours', () => {
    const now = new Date('2026-12-10T20:00:00Z'); // 01:30 on the 11th in India
    expect(daysUntil(new Date('2026-12-12T05:00:00Z'), now, ZONE)).toBe(1);
  });

  it('finds the start of the day, ISO week and month', () => {
    const now = new Date('2026-12-16T10:00:00Z'); // a Wednesday
    expect(periodStart('DAILY', now, 'UTC').toISOString()).toBe('2026-12-16T00:00:00.000Z');
    expect(periodStart('WEEKLY', now, 'UTC').toISOString()).toBe('2026-12-14T00:00:00.000Z');
    expect(periodStart('MONTHLY', now, 'UTC').toISOString()).toBe('2026-12-01T00:00:00.000Z');
    const sunday = new Date('2026-12-20T10:00:00Z');
    expect(periodStart('WEEKLY', sunday, 'UTC').toISOString()).toBe('2026-12-14T00:00:00.000Z');
  });
});

describe('cooldown and caps', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const facts = {
    now,
    lastQueuedAt: null,
    cooldownHours: 72,
    campaignMessagesInPeriod: 0,
    campaignMax: 3,
    studentMessagesInPeriod: 0,
    studentMax: 4,
  };

  it('blocks inside the cooldown only', () => {
    expect(cooldownActive(null, 72, now)).toBe(false);
    expect(cooldownActive(new Date(now.getTime() - 71 * 3_600_000), 72, now)).toBe(true);
    expect(cooldownActive(new Date(now.getTime() - 72 * 3_600_000), 72, now)).toBe(false);
  });

  it('reports the first blocker', () => {
    expect(sendBlocker(facts)).toBeNull();
    expect(sendBlocker({ ...facts, lastQueuedAt: new Date(now.getTime() - 3_600_000) })).toBe(
      'COOLDOWN',
    );
    expect(sendBlocker({ ...facts, campaignMessagesInPeriod: 3 })).toBe('CAMPAIGN_CAP');
    expect(sendBlocker({ ...facts, studentMessagesInPeriod: 4 })).toBe('PERIOD_CAP');
    expect(sendBlocker({ ...facts, campaignMessagesInPeriod: 3, studentMessagesInPeriod: 4 })).toBe(
      'CAMPAIGN_CAP',
    );
  });
});

describe('countdown and inactivity steps', () => {
  it('sends only the latest reached offset, once', () => {
    const offsets = [7, 3, 1];
    expect(offsetToSend(offsets, 10, new Set())).toBeNull();
    expect(offsetToSend(offsets, 7, new Set())).toBe(7);
    expect(offsetToSend(offsets, 5, new Set())).toBe(7);
    expect(offsetToSend(offsets, 5, new Set([7]))).toBeNull();
    // A job that was down for days catches up with the latest offset only.
    expect(offsetToSend(offsets, 1, new Set())).toBe(1);
    expect(offsetToSend(offsets, 0, new Set([1]))).toBeNull();
    expect(offsetToSend(offsets, -1, new Set())).toBeNull();
  });

  it('picks the strongest reached reminder step once per stretch of inactivity', () => {
    expect(reminderStepDue([3, 7, 14], 2, new Set())).toBeNull();
    expect(reminderStepDue([3, 7, 14], 3, new Set())).toBe(0);
    expect(reminderStepDue([3, 7, 14], 9, new Set())).toBe(1);
    expect(reminderStepDue([3, 7, 14], 9, new Set([1]))).toBeNull();
  });

  it('reads sent offsets and steps back from subject keys', () => {
    expect(sentOffsets(['cycle:e1:7', 'cycle:e2:3', 'material:m'], 'e1')).toEqual(new Set([7]));
    expect(sentSteps(['step:1:2026-12-01', 'step:2:2026-11-01'], '2026-12-01')).toEqual(
      new Set([1]),
    );
  });

  it('anchors on the deadline, falling back to the exam', () => {
    const cycle = {
      startsAt: new Date('2026-12-30T00:00:00Z'),
      registrationClosesAt: new Date('2026-12-20T00:00:00Z'),
    };
    expect(anchorInstant('REGISTRATION_DEADLINE', cycle)).toBe(cycle.registrationClosesAt);
    expect(anchorInstant('EXAM_DATE', cycle)).toBe(cycle.startsAt);
    expect(anchorInstant('REGISTRATION_DEADLINE', { ...cycle, registrationClosesAt: null })).toBe(
      cycle.startsAt,
    );
  });
});

describe('keys and links', () => {
  it('builds stable idempotency keys', () => {
    expect(idempotencyKey('c', 's', 'EMAIL', 'material:m')).toBe('engagement:c:s:EMAIL:material:m');
  });

  it('links only to in-app paths', () => {
    expect(linkFor('NEW_MATERIAL', { materialId: 'a/b' })).toBe(
      '/app/student/study-materials/a%2Fb',
    );
    expect(linkFor('NEW_MATERIAL', {})).toBe('/app/student/study-materials');
    expect(linkFor('PRACTICE_REMINDER', {})).toBe('/app/student/improvement-plan');
    expect(linkFor('UPCOMING_REATTEMPT', {})).toBe('/app/student/reattempt');
  });

  it('accepts client events of the client types only', () => {
    expect(isClientEventType('MATERIAL_VIEWED')).toBe(true);
    expect(isClientEventType('REREGISTRATION_COMPLETED')).toBe(false);
    expect(isClientEventType('nope')).toBe(false);
  });

  it('keeps only small, safe metadata', () => {
    expect(
      cleanMetadata({ source: 'bell', position: 2.7, surface: '<x>', email: 'a@b.c', extra: 1 }),
    ).toEqual({ source: 'bell', position: '2' });
    expect(cleanMetadata(undefined)).toEqual({});
  });
});

describe('preferences', () => {
  it('requires the promotional opt-in for SMS and honours the switches', () => {
    const defaults = DEFAULT_ENGAGEMENT_PREFERENCES;
    expect(channelAllowed('EMAIL', defaults)).toBe(true);
    expect(channelAllowed('IN_APP', defaults)).toBe(true);
    expect(channelAllowed('SMS', defaults)).toBe(false);
    expect(channelAllowed('SMS', { ...defaults, promotional: true })).toBe(true);
    expect(channelAllowed('SMS', { ...defaults, sms: false, promotional: true })).toBe(false);
    expect(channelAllowed('EMAIL', { ...defaults, email: false })).toBe(false);
    expect(channelAllowed('IN_APP', { ...defaults, inApp: false })).toBe(false);
  });
});

describe('rates and delivery status', () => {
  it('rounds to two decimals and never divides by zero', () => {
    expect(rate(1, 3)).toBe(33.33);
    expect(rate(2, 3)).toBe(66.67);
    expect(rate(5, 0)).toBe(0);
  });

  it('defines the open rate for email only', () => {
    const counts = { sent: 10, delivered: 8, opened: 4, clicked: 2, failed: 2 };
    expect(channelRates('EMAIL', counts)).toEqual({
      deliveryRate: 80,
      openRate: 50,
      clickRate: 25,
    });
    expect(channelRates('SMS', counts).openRate).toBe(0);
  });

  it('only moves status forward; failed and cancelled are final', () => {
    expect(mergeStatus('SENT', 'DELIVERED')).toBe('DELIVERED');
    expect(mergeStatus('DELIVERED', 'SENT')).toBe('DELIVERED');
    expect(mergeStatus('OPENED', 'QUEUED')).toBe('OPENED');
    expect(mergeStatus('SENT', 'FAILED')).toBe('FAILED');
    expect(mergeStatus('FAILED', 'DELIVERED')).toBe('FAILED');
    expect(mergeStatus('CANCELLED', 'OPENED')).toBe('CANCELLED');
  });

  it('maps provider statuses without leaking provider text', () => {
    expect(mapEmailStatus('DELIVERED')).toEqual({ status: 'DELIVERED', failureReason: null });
    expect(mapEmailStatus('BOUNCED')).toEqual({ status: 'FAILED', failureReason: 'BOUNCED' });
    expect(mapEmailStatus('SOMETHING_ELSE')).toBeNull();
    expect(mapMessageStatus('READ')).toEqual({ status: 'OPENED', failureReason: null });
    expect(mapMessageStatus('EXPIRED')).toEqual({ status: 'FAILED', failureReason: 'EXPIRED' });
    expect(mapMessageStatus('REJECTED')?.status).toBe('FAILED');
    expect(mapMessageStatus('??')).toBeNull();
  });
});

describe('metrics aggregation', () => {
  const row = (overrides: Partial<DailyRow>): DailyRow => ({
    day: '2026-12-10',
    campaign_id: 'c1',
    channel: 'EMAIL',
    audience: 10,
    queued: 10,
    sent: 10,
    delivered: 8,
    opened: 4,
    clicked: 2,
    failed: 2,
    material_views: 3,
    practice_starts: 2,
    practice_completions: 1,
    reregistration_started: 1,
    reregistration_completed: 1,
    ...overrides,
  });
  const range = { from: '2026-12-09', to: '2026-12-11' };
  const names = new Map([['c1', 'Campaign one']]);

  it('sums rows, fills empty days and computes rates', () => {
    const result = aggregateMetrics(
      [row({}), row({ channel: 'SMS', opened: 0, clicked: 0, day: '2026-12-11' })],
      names,
      range,
    );
    expect(result.totals.sent).toBe(20);
    expect(result.totals.deliveryRate).toBe(80);
    expect(result.totals.openRate).toBe(50); // email only
    expect(result.byDay.map((day) => day.day)).toEqual(['2026-12-09', '2026-12-10', '2026-12-11']);
    expect(result.byDay[0]?.sent).toBe(0);
    expect(result.byChannel.map((entry) => entry.channel)).toEqual(['EMAIL', 'SMS']);
    expect(result.byCampaign[0]).toMatchObject({ campaignId: 'c1', name: 'Campaign one' });
  });

  it('fills only the requested breakdown', () => {
    const result = aggregateMetrics([row({})], names, range, 'CHANNEL');
    expect(result.byChannel).toHaveLength(1);
    expect(result.byCampaign).toEqual([]);
    expect(result.byDay).toEqual([]);
  });

  it('carries no personal data', () => {
    const json = JSON.stringify(aggregateMetrics([row({})], names, range));
    expect(json).not.toMatch(/student|email@|mobile|phone|@/i);
  });

  it('is all zeros for no rows', () => {
    const result = aggregateMetrics([], names, range);
    expect(result.totals.sent).toBe(0);
    expect(result.totals.deliveryRate).toBe(0);
    expect(result.byCampaign).toEqual([]);
  });
});
