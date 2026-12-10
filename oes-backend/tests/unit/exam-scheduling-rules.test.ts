import { describe, expect, it } from 'vitest';

import { ROLES } from '../../src/common/constants/roles.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import {
  ageOn,
  derivePassMarks,
  derivePhase,
  formatInstant,
  formatReference,
  generateEventCode,
  newRegistrationStatus,
  reasonIssue,
  registrationStateOf,
  remainingCapacity,
  rescheduleImpact,
  scheduleIssues,
  slotIssues,
  slotStatusOf,
  studentEligibility,
  windowIssues,
} from '../../src/modules/exam-scheduling/exam-scheduling.rules.js';

const at = (iso: string) => new Date(iso);
const fields = (issues: { field: string }[]) => issues.map((issue) => issue.field);

const live = {
  status: 'PUBLISHED',
  registration_opens_at: at('2027-01-01T00:00:00Z'),
  registration_closes_at: at('2027-01-10T00:00:00Z'),
  starts_at: at('2027-01-15T09:00:00Z'),
  ends_at: at('2027-01-15T18:00:00Z'),
};

describe('exam event phase', () => {
  it('is decided by status first, then by the dates of a live event', () => {
    expect(derivePhase({ ...live, status: 'DRAFT' }, at('2027-01-05T00:00:00Z'))).toBe('DRAFT');
    expect(derivePhase({ ...live, status: 'CANCELLED' }, at('2027-01-05T00:00:00Z'))).toBe(
      'CANCELLED',
    );
    expect(derivePhase({ ...live, status: 'CLOSED' }, at('2027-01-05T00:00:00Z'))).toBe(
      'COMPLETED',
    );
    expect(derivePhase({ ...live, status: 'ARCHIVED' }, at('2027-01-05T00:00:00Z'))).toBe(
      'COMPLETED',
    );
    expect(derivePhase(live, at('2026-12-31T00:00:00Z'))).toBe('SCHEDULED');
    expect(derivePhase(live, at('2027-01-05T00:00:00Z'))).toBe('REGISTRATION_OPEN');
    expect(derivePhase(live, at('2027-01-10T00:00:00Z'))).toBe('REGISTRATION_CLOSED');
    expect(derivePhase(live, at('2027-01-15T09:00:00Z'))).toBe('IN_PROGRESS');
    expect(derivePhase(live, at('2027-01-15T18:00:00Z'))).toBe('COMPLETED');
  });

  it('treats the legacy SCHEDULED status like a live one and open dates as open', () => {
    expect(derivePhase({ ...live, status: 'SCHEDULED' }, at('2027-01-05T00:00:00Z'))).toBe(
      'REGISTRATION_OPEN',
    );
    const undated = {
      status: 'PUBLISHED',
      registration_opens_at: null,
      registration_closes_at: null,
      starts_at: null,
      ends_at: null,
    };
    expect(derivePhase(undated, at('2027-01-05T00:00:00Z'))).toBe('REGISTRATION_OPEN');
  });

  it('maps the phase to the registration state', () => {
    expect(registrationStateOf('DRAFT', 'DRAFT')).toBe('UNAVAILABLE');
    expect(registrationStateOf('PUBLISHED', 'SCHEDULED')).toBe('NOT_YET_OPEN');
    expect(registrationStateOf('PUBLISHED', 'REGISTRATION_OPEN')).toBe('OPEN');
    expect(registrationStateOf('PUBLISHED', 'REGISTRATION_CLOSED')).toBe('CLOSED');
    expect(registrationStateOf('PUBLISHED', 'IN_PROGRESS')).toBe('CLOSED');
    expect(registrationStateOf('CLOSED', 'COMPLETED')).toBe('CLOSED');
    expect(registrationStateOf('ARCHIVED', 'COMPLETED')).toBe('UNAVAILABLE');
    expect(registrationStateOf('CANCELLED', 'CANCELLED')).toBe('CANCELLED');
  });
});

describe('event window and deadline rules', () => {
  const ok = {
    startsAt: at('2027-01-15T09:00:00Z'),
    endsAt: at('2027-01-15T18:00:00Z'),
    registrationOpensAt: at('2027-01-01T00:00:00Z'),
    registrationClosesAt: at('2027-01-10T00:00:00Z'),
  };

  it('accepts a consistent window', () => {
    expect(windowIssues(ok)).toEqual([]);
    // The deadline may be exactly when the exam starts.
    expect(windowIssues({ ...ok, registrationClosesAt: ok.startsAt })).toEqual([]);
  });

  it('requires the start before the end', () => {
    expect(fields(windowIssues({ ...ok, endsAt: ok.startsAt }))).toEqual(['endsAt']);
    expect(fields(windowIssues({ ...ok, endsAt: at('2027-01-14T00:00:00Z') }))).toContain('endsAt');
  });

  it('keeps the deadline within the registration window and not after the start', () => {
    expect(
      fields(windowIssues({ ...ok, registrationClosesAt: at('2027-01-15T09:00:01Z') })),
    ).toEqual(['registrationClosesAt']);
    expect(
      fields(windowIssues({ ...ok, registrationOpensAt: at('2027-01-10T00:00:00Z') })),
    ).toEqual(['registrationOpensAt']);
  });

  it('compares only the values that are present', () => {
    expect(
      windowIssues({
        startsAt: null,
        endsAt: null,
        registrationOpensAt: null,
        registrationClosesAt: at('2027-01-10T00:00:00Z'),
      }),
    ).toEqual([]);
  });

  it('adds scheduling requirements when a draft is scheduled', () => {
    const base = {
      window: ok,
      hasTemplate: true,
      allocationMode: 'ADMIN_ASSIGNED' as const,
      openSlotCount: 0,
      now: at('2027-01-02T00:00:00Z'),
    };
    expect(scheduleIssues(base)).toEqual([]);
    expect(fields(scheduleIssues({ ...base, hasTemplate: false }))).toEqual(['templateVersionId']);
    expect(fields(scheduleIssues({ ...base, now: at('2027-02-01T00:00:00Z') }))).toEqual([
      'endsAt',
    ]);
    expect(
      fields(
        scheduleIssues({
          ...base,
          window: { ...ok, startsAt: null, endsAt: null, registrationClosesAt: null },
        }),
      ),
    ).toEqual(['startsAt', 'endsAt', 'registrationClosesAt']);
    // Students choose their own slot, so a self-select event needs a slot.
    expect(fields(scheduleIssues({ ...base, allocationMode: 'SELF_SELECT' }))).toEqual(['slots']);
    expect(scheduleIssues({ ...base, allocationMode: 'SELF_SELECT', openSlotCount: 1 })).toEqual(
      [],
    );
  });
});

describe('slot rules', () => {
  const window = {
    eventStartsAt: at('2027-01-15T09:00:00Z'),
    eventEndsAt: at('2027-01-15T18:00:00Z'),
  };
  const slot = {
    startsAt: at('2027-01-15T09:00:00Z'),
    endsAt: at('2027-01-15T12:00:00Z'),
    capacity: 1000,
    ...window,
  };

  it('accepts a slot inside the window with a positive whole capacity', () => {
    expect(slotIssues(slot)).toEqual([]);
    expect(slotIssues({ ...slot, endsAt: window.eventEndsAt })).toEqual([]);
  });

  it('rejects slots outside the window or with inverted times', () => {
    expect(fields(slotIssues({ ...slot, startsAt: at('2027-01-15T08:59:00Z') }))).toEqual([
      'startsAt',
    ]);
    expect(fields(slotIssues({ ...slot, endsAt: at('2027-01-15T18:01:00Z') }))).toEqual(['endsAt']);
    expect(fields(slotIssues({ ...slot, endsAt: slot.startsAt }))).toEqual(['endsAt']);
  });

  it('requires a capacity from 1 to the maximum, as a whole number', () => {
    for (const capacity of [0, -3, 1.5, 100_001]) {
      expect(fields(slotIssues({ ...slot, capacity }))).toEqual(['capacity']);
    }
    expect(slotIssues({ ...slot, capacity: 100_000 })).toEqual([]);
    expect(slotIssues({ ...slot, capacity: 1 })).toEqual([]);
  });

  it('derives the status and remaining capacity of a slot from the registered count', () => {
    expect(slotStatusOf('OPEN', 9, 10)).toBe('OPEN');
    expect(slotStatusOf('OPEN', 10, 10)).toBe('FULL');
    expect(slotStatusOf('CANCELLED', 0, 10)).toBe('CANCELLED');
    expect(remainingCapacity('OPEN', 4, 10)).toBe(6);
    expect(remainingCapacity('OPEN', 12, 10)).toBe(0);
    expect(remainingCapacity('CANCELLED', 0, 10)).toBe(0);
  });
});

describe('reschedule impact', () => {
  const slots = [
    { id: 's1', startsAt: at('2027-01-15T09:00:00Z'), endsAt: at('2027-01-15T12:00:00Z') },
    { id: 's2', startsAt: at('2027-01-15T13:00:00Z'), endsAt: at('2027-01-15T17:00:00Z') },
  ];
  const oldStartsAt = at('2027-01-15T09:00:00Z');

  it('keeps slots where they are and reports those that leave the new window', () => {
    const impact = rescheduleImpact({
      slots,
      oldStartsAt,
      newStartsAt: at('2027-01-15T10:00:00Z'),
      newEndsAt: at('2027-01-15T16:00:00Z'),
      handling: 'KEEP',
    });
    expect(impact.shiftedSlotCount).toBe(0);
    expect(impact.conflicts.map((c) => [c.slotId, c.reason])).toEqual([
      ['s1', 'Starts before the new exam window.'],
      ['s2', 'Ends after the new exam window.'],
    ]);
    expect(impact.slots).toEqual(slots);
  });

  it('shifts every slot by the same delta as the start', () => {
    const impact = rescheduleImpact({
      slots,
      oldStartsAt,
      newStartsAt: at('2027-01-16T09:00:00Z'),
      newEndsAt: at('2027-01-16T18:00:00Z'),
      handling: 'SHIFT',
    });
    expect(impact.conflicts).toEqual([]);
    expect(impact.shiftedSlotCount).toBe(2);
    expect(impact.slots.map((slot) => slot.startsAt.toISOString())).toEqual([
      '2027-01-16T09:00:00.000Z',
      '2027-01-16T13:00:00.000Z',
    ]);
  });

  it('still reports a conflict after shifting when the window is too short', () => {
    const impact = rescheduleImpact({
      slots,
      oldStartsAt,
      newStartsAt: at('2027-01-16T09:00:00Z'),
      newEndsAt: at('2027-01-16T15:00:00Z'),
      handling: 'SHIFT',
    });
    expect(impact.conflicts.map((c) => c.slotId)).toEqual(['s2']);
  });

  it('shifts nothing when only the deadline changes', () => {
    const impact = rescheduleImpact({
      slots,
      oldStartsAt,
      newStartsAt: oldStartsAt,
      newEndsAt: at('2027-01-15T18:00:00Z'),
      handling: 'SHIFT',
    });
    expect(impact.shiftedSlotCount).toBe(0);
    expect(impact.conflicts).toEqual([]);
  });
});

describe('eligibility', () => {
  const eligible = {
    userStatus: 'ACTIVE',
    deactivated: false,
    studentCategoryId: 'cat-1',
    categoryStatus: 'ASSIGNED',
    dateOfBirth: '2016-06-15',
    eventCategoryId: 'cat-1',
    eventAgeMin: null,
    eventAgeMax: null,
    eventStartsAt: at('2027-01-15T09:00:00Z'),
  };

  it('accepts an active student of the event category with a settled category', () => {
    expect(studentEligibility(eligible)).toEqual({ eligible: true, reason: null });
  });

  it('names the first reason that applies', () => {
    expect(studentEligibility({ ...eligible, userStatus: 'SUSPENDED' }).reason).toBe(
      'ACCOUNT_INACTIVE',
    );
    expect(studentEligibility({ ...eligible, deactivated: true }).reason).toBe('ACCOUNT_INACTIVE');
    expect(studentEligibility({ ...eligible, studentCategoryId: 'cat-2' }).reason).toBe(
      'NOT_ELIGIBLE_CATEGORY',
    );
    expect(studentEligibility({ ...eligible, studentCategoryId: null }).reason).toBe(
      'NOT_ELIGIBLE_CATEGORY',
    );
    expect(studentEligibility({ ...eligible, categoryStatus: 'PENDING_REVIEW' }).reason).toBe(
      'CATEGORY_REVIEW_PENDING',
    );
  });

  it('checks the exam’s own age range on the start date, both limits needed', () => {
    const ranged = { ...eligible, eventAgeMin: 9, eventAgeMax: 10 };
    expect(studentEligibility(ranged).eligible).toBe(true); // 10 on 2027-01-15
    expect(studentEligibility({ ...ranged, dateOfBirth: '2019-01-01' }).reason).toBe(
      'AGE_OUT_OF_RANGE',
    ); // 8 on the start date
    expect(studentEligibility({ ...ranged, dateOfBirth: '2015-01-15' }).reason).toBe(
      'AGE_OUT_OF_RANGE',
    ); // 12
    expect(studentEligibility({ ...eligible, eventAgeMin: 9, eventAgeMax: null }).eligible).toBe(
      true,
    );
  });

  it('counts whole years on a date, birthday included', () => {
    expect(ageOn('2016-01-15', at('2027-01-15T00:00:00Z'))).toBe(11);
    expect(ageOn('2016-01-16', at('2027-01-15T00:00:00Z'))).toBe(10);
    expect(ageOn('2016-12-31', at('2027-01-01T00:00:00Z'))).toBe(10);
  });

  it('writes reasons as "CODE: text"', () => {
    expect(reasonIssue('ALREADY_ASSIGNED')).toMatch(/^ALREADY_ASSIGNED: .+/);
    expect(reasonIssue('OUT_OF_SCOPE')).toMatch(/^OUT_OF_SCOPE: .+/);
  });
});

describe('derived values', () => {
  it('derives pass marks from the template percentage with two decimals', () => {
    expect(derivePassMarks(70, 40)).toBe(28);
    expect(derivePassMarks(35, 33.33)).toBe(11.67);
    expect(derivePassMarks(70, null)).toBeNull();
    expect(derivePassMarks(100, 0)).toBe(0);
  });

  it('writes the registration reference from the first 8 characters of the id', () => {
    expect(formatReference('1a2b3c4d-1111-2222-3333-444455556666')).toBe('REG-1A2B3C4D');
  });

  it('generates event codes the exam code rule accepts', () => {
    const code = generateEventCode(at('2027-01-15T09:00:00Z'), () => 0.5);
    expect(code).toMatch(/^EV-20270115-[A-Z0-9]{4}$/);
    expect(code).toMatch(/^[A-Z0-9][A-Z0-9_-]{0,49}$/);
    expect(generateEventCode(at('2027-01-15T09:00:00Z'))).toMatch(/^EV-20270115-[A-Z2-9]{4}$/);
  });

  it('confirms a booking at once only when the exam has no fee', () => {
    expect(newRegistrationStatus(0)).toBe('CONFIRMED');
    expect(newRegistrationStatus(500)).toBe('PENDING_PAYMENT');
  });

  it('formats instants in the organization time zone', () => {
    expect(formatInstant(at('2027-01-15T03:30:00Z'), 'Asia/Kolkata')).toContain('15 January 2027');
    expect(formatInstant(at('2027-01-15T03:30:00Z'), 'Asia/Kolkata')).toContain('09:00');
  });
});

describe('scheduling permissions', () => {
  it('lets central and school admins assign and only students select', () => {
    for (const role of [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN, ROLES.SCHOOL_ADMIN]) {
      expect(permissionsForRole(role)).toContain('exam-slots:assign');
      expect(permissionsForRole(role)).not.toContain('exam-slots:select');
    }
    expect(permissionsForRole(ROLES.STUDENT)).toContain('exam-slots:select');
    expect(permissionsForRole(ROLES.STUDENT)).not.toContain('exam-slots:assign');
    expect(permissionsForRole(ROLES.STUDENT)).not.toContain('exams:manage');
    expect(permissionsForRole(ROLES.SCHOOL_ADMIN)).not.toContain('exams:manage');
  });
});
