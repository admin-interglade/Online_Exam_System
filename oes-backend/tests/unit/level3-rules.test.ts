import { describe, expect, it } from 'vitest';

import {
  admitCardNumber,
  candidateSlots,
  confirmationOpen,
  formatRollNumber,
  isShortlisted,
  type PlanSlot,
  sameCriteria,
  signAdmitCardToken,
  slotProblems,
  slotsOverlap,
  verificationStatus,
  verifyAdmitCardToken,
  zonedInstant,
} from '../../src/modules/level3/level3.rules.js';

const SECRET = 'unit-test-secret-0123456789abcdef-0123456789';

const candidate = (over: Partial<Parameters<typeof isShortlisted>[0]> = {}) => ({
  qualified: true,
  score: 80,
  rank: 10,
  categoryId: 'cat-1',
  ...over,
});

describe('Level 3 shortlist criteria', () => {
  it('shortlists only qualified students that pass every given criterion', () => {
    expect(isShortlisted(candidate(), {})).toBe(true);
    expect(isShortlisted(candidate({ qualified: false }), {})).toBe(false);
    expect(isShortlisted(candidate(), { minimumScore: 80 })).toBe(true);
    expect(isShortlisted(candidate(), { minimumScore: 81 })).toBe(false);
    expect(isShortlisted(candidate(), { maximumRank: 10 })).toBe(true);
    expect(isShortlisted(candidate(), { maximumRank: 9 })).toBe(false);
    expect(isShortlisted(candidate(), { minimumScore: 70, maximumRank: 5 })).toBe(false);
  });

  it('never passes a rank limit without a rank, nor a score limit without a score', () => {
    expect(isShortlisted(candidate({ rank: null }), { maximumRank: 100 })).toBe(false);
    expect(isShortlisted(candidate({ score: null }), { minimumScore: 1 })).toBe(false);
    expect(isShortlisted(candidate({ rank: null }), { minimumScore: 50 })).toBe(true);
  });

  it('lets a category cut-off replace the general limits for that category', () => {
    const criteria = {
      minimumScore: 90,
      categoryCutoffs: [{ categoryId: 'cat-1', minimumScore: 70 }],
    };
    expect(isShortlisted(candidate(), criteria)).toBe(true);
    expect(isShortlisted(candidate({ categoryId: 'cat-2' }), criteria)).toBe(false);
  });

  it('compares criteria regardless of key and cut-off order', () => {
    expect(
      sameCriteria(
        { minimumScore: 70, maximumRank: 5 },
        { maximumRank: 5, minimumScore: 70, categoryCutoffs: [] },
      ),
    ).toBe(true);
    expect(sameCriteria({ minimumScore: 70 }, { minimumScore: 71 })).toBe(false);
    expect(
      sameCriteria(
        { categoryCutoffs: [{ categoryId: 'b' }, { categoryId: 'a' }] },
        { categoryCutoffs: [{ categoryId: 'a' }, { categoryId: 'b' }] },
      ),
    ).toBe(true);
  });
});

describe('Level 3 slots', () => {
  const slot = { reportingTime: '08:30', startTime: '09:00', endTime: '11:00', capacity: 75 };

  it('accepts a valid slot and names every problem of an invalid one', () => {
    expect(slotProblems(slot, 150)).toEqual([]);
    expect(slotProblems({ ...slot, endTime: '09:00' }, 150).map((p) => p.field)).toEqual([
      'endTime',
    ]);
    expect(slotProblems({ ...slot, reportingTime: '09:30' }, 150).map((p) => p.field)).toEqual([
      'reportingTime',
    ]);
    expect(slotProblems({ ...slot, capacity: 151 }, 150).map((p) => p.field)).toEqual(['capacity']);
    expect(slotProblems({ ...slot, reportingTime: '09:00' }, 150)).toEqual([]);
  });

  it('detects overlaps on the same date only', () => {
    const a = { examDate: '2026-12-15', startTime: '09:00', endTime: '11:00' };
    expect(slotsOverlap(a, { ...a, startTime: '10:00', endTime: '12:00' })).toBe(true);
    expect(slotsOverlap(a, { ...a, startTime: '11:00', endTime: '13:00' })).toBe(false);
    expect(slotsOverlap(a, { ...a, examDate: '2026-12-16' })).toBe(false);
  });

  it('formats roll numbers', () => {
    expect(formatRollNumber(125)).toBe('L3-00125');
    expect(formatRollNumber(1)).toBe('L3-00001');
    // Roll numbers restart per exam; admit card numbers do not collide across exams.
    expect(admitCardNumber('aaaaaa11-0000', 'L3-00001', 1)).toBe('ADM-AAAAAA-L3-00001-1');
    expect(admitCardNumber('bbbbbb22-0000', 'L3-00001', 1)).not.toBe(
      admitCardNumber('aaaaaa11-0000', 'L3-00001', 1),
    );
  });
});

describe('Level 3 automatic allocation planner', () => {
  const slot = (id: string, over: Partial<PlanSlot> = {}): PlanSlot => ({
    slotId: id,
    venueId: `v-${id}`,
    venueCity: 'Pune',
    venueState: 'Maharashtra',
    examDate: '2026-12-15',
    startTime: '09:00',
    venueName: `Venue ${id}`,
    capacity: 10,
    allocated: 0,
    venueCapacity: 10,
    venueAllocated: 0,
    schools: new Map(),
    ...over,
  });
  const person = { studentId: 's', schoolId: 'school-1', city: 'Pune', state: null, address: null };

  it('LOCATION offers only venues in the student city, then state, never far venues', () => {
    const delhi = slot('d', { venueCity: 'Delhi', venueState: 'Delhi' });
    const mumbai = slot('m', { venueCity: 'Mumbai', venueState: 'Maharashtra' });
    const pune = slot('p');
    const order = candidateSlots('LOCATION', { ...person, state: 'Maharashtra' }, [
      delhi,
      mumbai,
      pune,
    ]);
    expect(order.map((item) => item.slotId)).toEqual(['p', 'm']);
    expect(candidateSlots('LOCATION', { ...person, city: 'Chennai' }, [delhi])).toEqual([]);
    // Without a city, the address text is matched.
    const byAddress = candidateSlots(
      'LOCATION',
      { ...person, city: null, address: 'Baner, pune 411045' },
      [delhi, pune],
    );
    expect(byAddress.map((item) => item.slotId)).toEqual(['p']);
  });

  it('skips full slots and full venues', () => {
    const full = slot('a', { allocated: 10 });
    const venueFull = slot('b', { venueAllocated: 10 });
    const open = slot('c');
    expect(
      candidateSlots('CAPACITY', person, [full, venueFull, open]).map((s) => s.slotId),
    ).toEqual(['c']);
  });

  it('CAPACITY fills in order, BALANCED spreads, SCHOOL keeps a school together', () => {
    const a = slot('a', { allocated: 4, startTime: '09:00' });
    const b = slot('b', { allocated: 1, startTime: '12:00' });
    expect(candidateSlots('CAPACITY', person, [b, a])[0]?.slotId).toBe('a');
    expect(candidateSlots('BALANCED', person, [a, b])[0]?.slotId).toBe('b');
    const together = slot('a', { allocated: 4, schools: new Map([['school-1', 3]]) });
    const emptier = slot('b', { allocated: 0 });
    expect(candidateSlots('SCHOOL', person, [emptier, together])[0]?.slotId).toBe('a');
    expect(
      candidateSlots('SCHOOL', { ...person, schoolId: 'other' }, [together, emptier])[0]?.slotId,
    ).toBe('b');
  });
});

describe('Level 3 admit card token', () => {
  it('round-trips a signed token that holds ids only', () => {
    const token = signAdmitCardToken(SECRET, { admitCardId: 'card-1', version: 2 });
    expect(verifyAdmitCardToken(SECRET, token)).toEqual({ admitCardId: 'card-1', version: 2 });
    const payload = Buffer.from(token.split('.')[1] ?? '', 'base64url').toString();
    expect(Object.keys(JSON.parse(payload) as object).sort()).toEqual(['c', 'v']);
  });

  it('rejects tampered, foreign, truncated and malformed tokens', () => {
    const token = signAdmitCardToken(SECRET, { admitCardId: 'card-1', version: 1 });
    expect(verifyAdmitCardToken('another-secret-another-secret-123456', token)).toBeNull();
    expect(verifyAdmitCardToken(SECRET, `${token}x`)).toBeNull();
    const [version, , signature] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ c: 'card-2', v: 1 })).toString('base64url');
    expect(
      verifyAdmitCardToken(SECRET, `${version ?? ''}.${forged}.${signature ?? ''}`),
    ).toBeNull();
    for (const bad of ['', 'abc', 'v1..', 'v2.a.b', 'v1.a.b.c']) {
      expect(verifyAdmitCardToken(SECRET, bad)).toBeNull();
    }
  });
});

describe('Level 3 verification state and times', () => {
  const now = new Date('2026-12-15T05:00:00Z');
  const slotEnd = new Date('2026-12-15T09:00:00Z');

  it('maps the stored card to what venue staff see', () => {
    const base = { allocationActive: true, slotEnd, now };
    expect(verificationStatus({ ...base, cardStatus: 'PUBLISHED' })).toBe('VALID');
    expect(verificationStatus({ ...base, cardStatus: 'GENERATED' })).toBe('NOT_PUBLISHED');
    expect(verificationStatus({ ...base, cardStatus: 'SUPERSEDED' })).toBe('SUPERSEDED');
    expect(verificationStatus({ ...base, cardStatus: 'CANCELLED' })).toBe('CANCELLED');
    expect(verificationStatus({ ...base, cardStatus: 'PUBLISHED', allocationActive: false })).toBe(
      'CANCELLED',
    );
    expect(
      verificationStatus({
        ...base,
        cardStatus: 'PUBLISHED',
        now: new Date('2026-12-17T00:00:00Z'),
      }),
    ).toBe('EXPIRED');
  });

  it('opens the confirmation inside its window and before the slot starts', () => {
    const slotStart = new Date('2026-12-15T03:30:00Z');
    const window = {
      opensAt: new Date('2026-12-10T00:00:00Z'),
      closesAt: new Date('2026-12-14T00:00:00Z'),
    };
    expect(confirmationOpen({ ...window, slotStart, now: new Date('2026-12-12T00:00:00Z') })).toBe(
      true,
    );
    expect(confirmationOpen({ ...window, slotStart, now: new Date('2026-12-09T00:00:00Z') })).toBe(
      false,
    );
    expect(confirmationOpen({ ...window, slotStart, now: new Date('2026-12-14T12:00:00Z') })).toBe(
      false,
    );
    expect(
      confirmationOpen({
        opensAt: null,
        closesAt: null,
        slotStart,
        now: new Date('2026-12-15T04:00:00Z'),
      }),
    ).toBe(false);
    expect(
      confirmationOpen({
        opensAt: null,
        closesAt: null,
        slotStart,
        now: new Date('2026-12-14T23:00:00Z'),
      }),
    ).toBe(true);
  });

  it('converts local slot times in the organization time zone', () => {
    expect(zonedInstant('2026-12-15', '09:00', 'Asia/Kolkata').toISOString()).toBe(
      '2026-12-15T03:30:00.000Z',
    );
    expect(zonedInstant('2026-07-01', '09:00', 'America/New_York').toISOString()).toBe(
      '2026-07-01T13:00:00.000Z',
    );
    expect(zonedInstant('2026-12-15', '09:00', 'UTC').toISOString()).toBe(
      '2026-12-15T09:00:00.000Z',
    );
  });
});
