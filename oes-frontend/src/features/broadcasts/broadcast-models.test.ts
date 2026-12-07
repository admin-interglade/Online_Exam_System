import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { parseBroadcastPage, parsePreview } from '@/services/broadcasts/broadcast-parsers';
import { broadcastListParams } from '@/services/broadcasts/broadcast-service';

import {
  type BroadcastValues,
  EMPTY_BROADCAST,
  targetingKey,
  toInput,
  validateBroadcast,
} from './broadcast-form-model';
import { DEFAULT_QUERY } from './list-model';
import { describeHours, reminderErrors, toReminderInput } from './reminder-model';

const LIMITS = { title: 200, message: 2000 };
const NOW = new Date('2026-12-07T06:00:00.000Z'); // 11:30 in Asia/Kolkata
const VALID: BroadcastValues = {
  ...EMPTY_BROADCAST,
  title: ' Exam centre change ',
  message: 'The centre has moved.',
  targetType: 'SCHOOL',
  schoolIds: ['s-1'],
  channels: ['EMAIL', 'IN_APP'],
};

describe('broadcast form rules', () => {
  it('requires a title, a message, an audience and a channel', () => {
    expect(validateBroadcast(EMPTY_BROADCAST, LIMITS, 'Asia/Kolkata', NOW)).toEqual({
      title: 'Enter a title.',
      message: 'Enter the message.',
      targetType: 'Choose who receives the announcement.',
      channels: 'Select at least one channel.',
    });
    expect(validateBroadcast(VALID, LIMITS, 'Asia/Kolkata', NOW)).toEqual({});
  });

  it('requires the lists of the chosen target type and two lists for a combination', () => {
    expect(
      validateBroadcast({ ...VALID, schoolIds: [] }, LIMITS, 'Asia/Kolkata', NOW).schoolIds,
    ).toBe('Select at least one.');
    expect(
      validateBroadcast({ ...VALID, targetType: 'COMBINATION' }, LIMITS, 'Asia/Kolkata', NOW)
        .targetType,
    ).toMatch(/at least two/);
    expect(
      validateBroadcast(
        { ...VALID, targetType: 'COMBINATION', examLevelIds: ['l-1'] },
        LIMITS,
        'Asia/Kolkata',
        NOW,
      ),
    ).toEqual({});
  });

  it('refuses a schedule that is not in the future of the organization time zone', () => {
    const scheduled: BroadcastValues = { ...VALID, sendMode: 'SCHEDULED' };
    expect(validateBroadcast(scheduled, LIMITS, 'Asia/Kolkata', NOW)).toEqual({
      scheduledDate: 'Choose the date.',
      scheduledTime: 'Choose the time.',
    });
    expect(
      validateBroadcast(
        { ...scheduled, scheduledDate: '2026-12-07', scheduledTime: '11:30' },
        LIMITS,
        'Asia/Kolkata',
        NOW,
      ).scheduledTime,
    ).toMatch(/in the future/);
    expect(
      validateBroadcast(
        { ...scheduled, scheduledDate: '2026-12-07', scheduledTime: '11:31' },
        LIMITS,
        'Asia/Kolkata',
        NOW,
      ),
    ).toEqual({});
  });

  it('builds the request with only the lists of the target type and the request id', () => {
    expect(toInput({ ...VALID, categoryIds: ['c-9'] }, 'req-1')).toEqual({
      title: 'Exam centre change',
      message: 'The centre has moved.',
      targetType: 'SCHOOL',
      schoolIds: ['s-1'],
      categoryIds: [],
      examLevelIds: [],
      channels: ['EMAIL', 'IN_APP'],
      sendMode: 'IMMEDIATE',
      clientRequestId: 'req-1',
    });
  });

  it('changes the preview key when the audience or channels change, not the text', () => {
    const key = targetingKey(VALID);
    expect(targetingKey({ ...VALID, title: 'Other', message: 'Other' })).toBe(key);
    expect(targetingKey({ ...VALID, schoolIds: ['s-1', 's-2'] })).not.toBe(key);
    expect(targetingKey({ ...VALID, channels: ['EMAIL'] })).not.toBe(key);
  });
});

describe('broadcast API mapping', () => {
  it('sends only the filters that are set', () => {
    expect(broadcastListParams(DEFAULT_QUERY)).toEqual({
      page: '1',
      pageSize: String(DEFAULT_QUERY.pageSize),
      sort: expect.any(String) as string,
    });
    expect(
      broadcastListParams({ ...DEFAULT_QUERY, q: ' exam ', status: 'SCHEDULED', channel: 'SMS' }),
    ).toMatchObject({ q: 'exam', status: 'SCHEDULED', channel: 'SMS' });
  });

  it('rejects a response that is not a broadcast page or an audience preview', () => {
    expect(() => parseBroadcastPage({ success: true, data: [{ title: 'x' }] })).toThrow(ApiError);
    expect(() => parsePreview({ success: true, data: { totalEligible: 'many' } })).toThrow(
      ApiError,
    );
  });
});

describe('exam reminder rules', () => {
  const limits = { maxIntervals: 3, minHours: 1, maxHours: 720 };

  it('describes hours and whole days', () => {
    expect(describeHours('72')).toBe('3 days before the exam');
    expect(describeHours('1')).toBe('1 hour before the exam');
    expect(describeHours('x')).toBe('Whole hours');
  });

  it('refuses invalid, out-of-range and repeated intervals', () => {
    const errors = reminderErrors(
      { enabled: true, intervals: ['24', 'abc', '0', '24'], channels: [] },
      limits,
    );
    expect(errors.intervals).toEqual([
      null,
      'Enter a whole number of hours.',
      'Use 1 to 720 hours.',
      'This interval is already in the list.',
    ]);
    expect(errors.list).toBe('Use at most 3 intervals.');
    expect(errors.channels).toBe('Select at least one channel to send reminders.');
  });

  it('allows empty intervals and channels only while reminders are off', () => {
    const draft = { enabled: false, intervals: [], channels: [] };
    expect(reminderErrors(draft, limits)).toEqual({ intervals: [], list: null, channels: null });
    expect(reminderErrors({ ...draft, enabled: true }, limits).list).toMatch(/at least one/);
    expect(toReminderInput({ enabled: true, intervals: [' 24 ', '2'], channels: ['SMS'] })).toEqual(
      { enabled: true, intervalsHours: [24, 2], channels: ['SMS'] },
    );
  });
});
