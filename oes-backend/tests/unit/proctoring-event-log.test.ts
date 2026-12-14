import { describe, expect, it } from 'vitest';

import {
  decodeTimelineCursor,
  encodeTimelineCursor,
} from '../../src/modules/exam-monitoring/exam-monitoring.rules.js';
import { timelineQuerySchema } from '../../src/modules/exam-monitoring/exam-monitoring.schemas.js';
import {
  deviceInfoSchema,
  proctorEventBatchBodySchema,
} from '../../src/modules/exam-runner/exam-runner.schemas.js';
import {
  acceptsLateEvents,
  clampToAttempt,
  type IncomingEvent,
  LATE_EVENT_GRACE_MS,
  MAX_BATCH_EVENTS,
  planBatch,
  retentionUntil,
  sectionPositionOf,
} from '../../src/modules/exam-runner/proctor-ingestion.js';
import { PROCTORING_RETENTION_SETTING } from '../../src/modules/system-settings/index.js';

const at = '2026-12-12T10:00:00.000Z';
const event = (eventId: string, extra: Partial<IncomingEvent> = {}): IncomingEvent => ({
  eventType: 'TAB_SWITCH',
  eventId,
  occurredAt: at,
  ...extra,
});
const fresh = {
  known: new Map<string, 'INFO' | 'WARNING' | 'CRITICAL'>(),
  latestNetwork: null,
  stored: 0,
  cap: 200,
  endedAt: null,
};

describe('planBatch', () => {
  it('stores new events and marks retries of stored ones as duplicates', () => {
    const plan = planBatch([event('evt-00001'), event('evt-00002')], {
      ...fresh,
      known: new Map([['evt-00001', 'WARNING']]),
    });
    expect(plan).toEqual([{ action: 'DUPLICATE', severity: 'WARNING' }, { action: 'STORE' }]);
  });

  it('stores an id repeated inside one batch once', () => {
    expect(planBatch([event('evt-00001'), event('evt-00001')], fresh)).toEqual([
      { action: 'STORE' },
      { action: 'DUPLICATE', severity: null },
    ]);
  });

  it('rejects metadata that does not fit the type, and keeps the other events', () => {
    const plan = planBatch(
      [
        event('evt-00001', { eventType: 'KEYBOARD_SHORTCUT', metadata: { shortcut: 'NOPE' } }),
        event('evt-00002'),
      ],
      fresh,
    );
    expect(plan[0]).toMatchObject({ action: 'REJECT', reason: 'INVALID_METADATA' });
    expect(plan[1]).toEqual({ action: 'STORE' });
  });

  it('keeps one disconnect/reconnect pair per outage, across the batch and the stored state', () => {
    const plan = planBatch(
      [
        event('net-00001', { eventType: 'NETWORK_RECONNECTED' }),
        event('net-00002', { eventType: 'NETWORK_DISCONNECTED' }),
        event('net-00003', { eventType: 'NETWORK_DISCONNECTED' }),
        event('net-00004', { eventType: 'NETWORK_RECONNECTED' }),
      ],
      fresh,
    );
    expect(plan.map((decision) => decision.action)).toEqual(['DROP', 'STORE', 'DROP', 'STORE']);
    expect(
      planBatch([event('net-00005', { eventType: 'NETWORK_DISCONNECTED' })], {
        ...fresh,
        latestNetwork: 'NETWORK_DISCONNECTED',
      })[0],
    ).toEqual({ action: 'DROP', reason: 'REPEATED_NETWORK_STATE' });
  });

  it('drops events past the per-attempt cap, counting the ones stored before', () => {
    const plan = planBatch([event('evt-00001'), event('evt-00002')], {
      ...fresh,
      stored: 199,
    });
    expect(plan).toEqual([{ action: 'STORE' }, { action: 'DROP', reason: 'EVENT_LIMIT' }]);
  });

  it('for an ended attempt keeps the events from before the end only (clock skew allowed)', () => {
    const endedAt = new Date('2026-12-12T10:30:00.000Z');
    const plan = planBatch(
      [
        event('evt-00001', { occurredAt: '2026-12-12T10:29:00.000Z' }),
        event('evt-00002', { occurredAt: '2026-12-12T10:30:30.000Z' }),
        event('evt-00003', { occurredAt: '2026-12-12T10:35:00.000Z' }),
      ],
      { ...fresh, endedAt },
    );
    expect(plan).toEqual([
      { action: 'STORE' },
      { action: 'STORE' },
      { action: 'DROP', reason: 'AFTER_ATTEMPT_END' },
    ]);
  });
});

describe('ingestion helpers', () => {
  it('clamps the browser time into the attempt', () => {
    const start = new Date('2026-12-12T10:00:00Z');
    const end = new Date('2026-12-12T11:00:00Z');
    expect(clampToAttempt(new Date('2026-12-12T09:00:00Z'), start, end)).toEqual(start);
    expect(clampToAttempt(new Date('2026-12-12T12:00:00Z'), start, end)).toEqual(end);
    const inside = new Date('2026-12-12T10:15:00Z');
    expect(clampToAttempt(inside, start, end)).toEqual(inside);
  });

  it('accepts late events for 24 hours after the end', () => {
    const ended = new Date('2026-12-12T10:00:00Z');
    expect(acceptsLateEvents(null, ended)).toBe(false);
    expect(acceptsLateEvents(ended, new Date(ended.getTime() + LATE_EVENT_GRACE_MS))).toBe(true);
    expect(acceptsLateEvents(ended, new Date(ended.getTime() + LATE_EVENT_GRACE_MS + 1))).toBe(
      false,
    );
  });

  it('reads the runner section ids', () => {
    expect(sectionPositionOf('section-1')).toBe(1);
    expect(sectionPositionOf('section-12')).toBe(12);
    expect(sectionPositionOf('section-0')).toBeNull();
    expect(sectionPositionOf('section-x')).toBeNull();
    expect(sectionPositionOf(undefined)).toBeNull();
  });

  it('computes retention from the write time', () => {
    expect(retentionUntil(new Date('2026-01-01T00:00:00Z'), 90)).toEqual(
      new Date('2026-04-01T00:00:00Z'),
    );
  });
});

describe('batch request', () => {
  const body = (events: unknown[], extra: Record<string, unknown> = {}) => ({ events, ...extra });
  const valid = { eventType: 'TAB_SWITCH', eventId: 'evt-00001', occurredAt: at };

  it('requires an id on each event and at most 50 events', () => {
    expect(proctorEventBatchBodySchema.safeParse(body([valid])).success).toBe(true);
    expect(
      proctorEventBatchBodySchema.safeParse(body([{ ...valid, eventId: undefined }])).success,
    ).toBe(false);
    expect(proctorEventBatchBodySchema.safeParse(body([])).success).toBe(false);
    const many = Array.from({ length: MAX_BATCH_EVENTS + 1 }, (_, index) => ({
      ...valid,
      eventId: `evt-${String(index).padStart(5, '0')}`,
    }));
    expect(proctorEventBatchBodySchema.safeParse(body(many)).success).toBe(false);
  });

  it('takes the question, section and snapshot reference, and bounded device details', () => {
    const parsed = proctorEventBatchBodySchema.safeParse(
      body(
        [
          {
            ...valid,
            questionId: '3f1c1c62-0a39-4b5f-9b4e-0c0b9a1d2e3f',
            sectionId: 'section-2',
            snapshotRef: 'snap-000001',
          },
        ],
        { device: { platform: 'Windows', screen: '1920x1080', cores: 8, touch: false } },
      ),
    );
    expect(parsed.success).toBe(true);
    expect(deviceInfoSchema.safeParse({ screen: 'huge' }).success).toBe(false);
    expect(deviceInfoSchema.safeParse({ userAgent: 'x' }).success).toBe(false);
  });
});

describe('timeline query', () => {
  it('reads comma-separated filters and rejects unknown values', () => {
    const parsed = timelineQuerySchema.parse({
      types: 'TAB_SWITCH, NO_FACE',
      severities: 'CRITICAL',
      limit: '20',
    });
    expect(parsed).toMatchObject({
      types: ['TAB_SWITCH', 'NO_FACE'],
      severities: ['CRITICAL'],
      limit: 20,
    });
    expect(timelineQuerySchema.safeParse({ types: 'HACKED' }).success).toBe(false);
    expect(timelineQuerySchema.safeParse({ limit: '500' }).success).toBe(false);
    expect(
      timelineQuerySchema.safeParse({
        from: '2026-12-12T11:00:00Z',
        to: '2026-12-12T10:00:00Z',
      }).success,
    ).toBe(false);
  });

  it('round-trips its cursor and refuses a forged one', () => {
    const position = {
      occurredAt: new Date('2026-12-12T10:00:00.123Z'),
      id: '3f1c1c62-0a39-4b5f-9b4e-0c0b9a1d2e3f',
    };
    expect(decodeTimelineCursor(encodeTimelineCursor(position))).toEqual(position);
    expect(decodeTimelineCursor('bm90LWEtY3Vyc29y')).toBeNull();
    expect(
      decodeTimelineCursor(
        Buffer.from('2026-12-12T10:00:00.000Z|not-a-uuid').toString('base64url'),
      ),
    ).toBeNull();
  });
});

describe('proctoring.retention setting', () => {
  it('bounds the retention days', () => {
    const { schema } = PROCTORING_RETENTION_SETTING;
    expect(schema.safeParse({ eventDays: 180, snapshotDays: 30 }).success).toBe(true);
    expect(schema.safeParse({ eventDays: 7 }).success).toBe(false);
    expect(schema.safeParse({ snapshotDays: 1000 }).success).toBe(false);
    expect(schema.safeParse({ forever: true }).success).toBe(false);
  });
});
