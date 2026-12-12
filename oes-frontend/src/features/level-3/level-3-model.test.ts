import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  criteriaToValues,
  describeLevel3Failure,
  EMPTY_SLOT,
  EMPTY_VENUE,
  formatClock,
  formatDay,
  isoToLocal,
  localToIso,
  toCriteria,
  validateCriteria,
  validateReason,
  validateSlot,
  validateVenue,
} from './level-3-model';

describe('formatting', () => {
  it('formats a calendar day without a time zone shift', () => {
    expect(formatDay('2026-12-15')).toBe('15 Dec 2026');
    expect(formatDay(null)).toBe('—');
  });

  it('formats a clock time', () => {
    expect(formatClock('09:00')).toBe('9:00 AM');
    expect(formatClock('13:30')).toBe('1:30 PM');
    expect(formatClock('00:05')).toBe('12:05 AM');
  });

  it('round-trips a local date time', () => {
    const iso = localToIso('2026-12-01T09:30');
    expect(iso).not.toBeNull();
    expect(isoToLocal(iso)).toBe('2026-12-01T09:30');
    expect(localToIso('')).toBeNull();
  });
});

describe('criteria', () => {
  it('accepts empty criteria and numbers', () => {
    expect(validateCriteria({ minimumScore: '', maximumRank: '' })).toEqual({});
    expect(toCriteria({ minimumScore: '70', maximumRank: '500' })).toEqual({
      minimumScore: 70,
      maximumRank: 500,
      categoryCutoffs: [],
    });
    expect(criteriaToValues({ minimumScore: null, maximumRank: 5, categoryCutoffs: [] })).toEqual({
      minimumScore: '',
      maximumRank: '5',
    });
  });

  it('rejects a negative score and a fractional rank', () => {
    const errors = validateCriteria({ minimumScore: '-1', maximumRank: '2.5' });
    expect(errors.minimumScore).toBeDefined();
    expect(errors.maximumRank).toBeDefined();
  });
});

describe('venue and slot rules', () => {
  const venue = {
    ...EMPTY_VENUE,
    name: 'ABC',
    address: 'Main Road',
    city: 'Pune',
    state: 'MH',
    pincode: '411001',
    capacity: '150',
  };

  it('accepts a complete venue', () => {
    expect(validateVenue(venue)).toEqual({});
  });

  it('rejects a bad PIN, an empty name and a capacity below the allocated students', () => {
    const errors = validateVenue({ ...venue, name: '', pincode: '12', capacity: '5' }, 10);
    expect(errors.name).toBeDefined();
    expect(errors.pincode).toBeDefined();
    expect(errors.capacity).toContain('10');
  });

  it('validates slot times and capacity like the server', () => {
    const slot = {
      ...EMPTY_SLOT,
      examDate: '2026-12-15',
      reportingTime: '08:30',
      startTime: '09:00',
      endTime: '11:00',
      capacity: '75',
    };
    expect(validateSlot(slot, 150)).toEqual({});
    expect(validateSlot({ ...slot, endTime: '09:00' }, 150).endTime).toBeDefined();
    expect(validateSlot({ ...slot, reportingTime: '09:30' }, 150).reportingTime).toBeDefined();
    expect(validateSlot({ ...slot, capacity: '200' }, 150).capacity).toBeDefined();
    expect(validateSlot({ ...slot, capacity: '10' }, 150, 20).capacity).toContain('20');
  });

  it('requires a reason of at least three characters', () => {
    expect(validateReason('ab')).toBeDefined();
    expect(validateReason('Venue change')).toBeUndefined();
  });
});

describe('failures', () => {
  const api = (status: number, code?: string) =>
    new ApiError(status === 409 ? 'conflict' : 'unknown', { status, code });

  it('explains the contract codes in its own words', () => {
    expect(describeLevel3Failure(api(409, 'LEVEL2_NOT_PUBLISHED'), 'generate').title).toContain(
      'not published',
    );
    expect(describeLevel3Failure(api(409, 'VENUE_HAS_ALLOCATIONS'), 'venue').message).toContain(
      'Deactivate',
    );
  });

  it('explains a refused admit card download as an attendance matter', () => {
    expect(describeLevel3Failure(api(409), 'download').message).toContain(
      'Confirm your attendance',
    );
  });
});
