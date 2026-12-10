import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { type EventSlot, type ExamEventDetail } from '@/types/exam-scheduling';

import {
  assignmentRejections,
  changedInstants,
  DEFAULT_QUERY,
  describeSchedulingFailure,
  eventFieldErrorsFrom,
  type EventForm,
  eventFormFrom,
  eventInputFrom,
  hasFilters,
  HEADLINE,
  parseIssue,
  queuedText,
  readQuery,
  type RescheduleForm,
  rescheduleFormFrom,
  rescheduleInputFrom,
  slotChanges,
  slotFormFrom,
  slotInputFrom,
  validateCancelReason,
  validateEventForm,
  validateReschedule,
  validateSlotForm,
  writeQuery,
} from './scheduling-model';

const TZ = 'Asia/Kolkata';
const UUID = '11111111-1111-4111-8111-111111111111';

function form(overrides: Partial<EventForm> = {}): EventForm {
  return {
    name: 'Level 1 Junior 2027',
    categoryId: 'cat',
    examLevelId: 'lvl',
    templateVersionId: 'ver',
    startsAt: '2027-01-15T09:00',
    endsAt: '2027-01-15T18:00',
    registrationOpensAt: '',
    registrationClosesAt: '2027-01-10T23:59',
    allocationMode: 'SELF_SELECT',
    ...overrides,
  };
}

const EVENT = {
  id: 'ev',
  name: 'Level 1 Junior 2027',
  category: { id: 'cat', name: 'Junior' },
  level: { id: 'lvl', name: 'Level 1', sequence: 1 },
  templateVersion: { versionId: 'ver' },
  allocationMode: 'SELF_SELECT',
  startsAt: '2027-01-15T09:00:00+05:30',
  endsAt: '2027-01-15T18:00:00+05:30',
  registrationOpensAt: null,
  registrationClosesAt: '2027-01-10T23:59:00+05:30',
  updatedAt: '2026-12-01T10:00:00.000Z',
} as unknown as ExamEventDetail;

const SLOT = {
  id: 's1',
  label: 'Morning',
  startsAt: '2027-01-15T09:00:00+05:30',
  endsAt: '2027-01-15T12:00:00+05:30',
  capacity: 100,
  registeredCount: 40,
  remainingCapacity: 60,
  status: 'OPEN',
  updatedAt: '2026-12-01T10:00:00.000Z',
} as unknown as EventSlot;

describe('event form', () => {
  it('accepts a consistent form', () => {
    expect(validateEventForm(form(), TZ)).toEqual({});
  });

  it('requires the name, category, level, template, dates and deadline', () => {
    const errors = validateEventForm(
      form({
        name: ' ',
        categoryId: null,
        examLevelId: null,
        templateVersionId: null,
        startsAt: '',
        endsAt: '',
        registrationClosesAt: '',
      }),
      TZ,
    );
    expect(Object.keys(errors).sort()).toEqual([
      'categoryId',
      'endsAt',
      'examLevelId',
      'name',
      'registrationClosesAt',
      'startsAt',
      'templateVersionId',
    ]);
  });

  it('puts the start before the end and the deadline no later than the start', () => {
    expect(validateEventForm(form({ endsAt: '2027-01-15T09:00' }), TZ).endsAt).toMatch(
      /after the start/,
    );
    expect(validateEventForm(form({ registrationClosesAt: '2027-01-15T09:01' }), TZ)).toEqual({
      registrationClosesAt: 'The deadline cannot be after the exam starts.',
    });
    expect(validateEventForm(form({ registrationClosesAt: '2027-01-15T09:00' }), TZ)).toEqual({});
  });

  it('opens registration before the deadline when an opening time is given', () => {
    expect(validateEventForm(form({ registrationOpensAt: '2027-01-11T00:00' }), TZ)).toEqual({
      registrationOpensAt: 'Registration must open before the deadline.',
    });
    expect(validateEventForm(form({ registrationOpensAt: '2027-01-01T00:00' }), TZ)).toEqual({});
  });

  it('rejects an impossible date', () => {
    expect(validateEventForm(form({ startsAt: '2027-02-30T09:00' }), TZ).startsAt).toMatch(/valid/);
  });

  it('builds the request with every instant in the organization zone and its offset', () => {
    expect(eventInputFrom(form(), TZ)).toEqual({
      name: 'Level 1 Junior 2027',
      templateVersionId: 'ver',
      categoryId: 'cat',
      examLevelId: 'lvl',
      startsAt: '2027-01-15T09:00:00+05:30',
      endsAt: '2027-01-15T18:00:00+05:30',
      registrationOpensAt: null,
      registrationClosesAt: '2027-01-10T23:59:00+05:30',
      allocationMode: 'SELF_SELECT',
    });
  });

  it('fills the form from a saved event in the organization zone', () => {
    expect(eventFormFrom(EVENT, TZ)).toMatchObject({
      startsAt: '2027-01-15T09:00',
      endsAt: '2027-01-15T18:00',
      registrationClosesAt: '2027-01-10T23:59',
      registrationOpensAt: '',
      templateVersionId: 'ver',
    });
  });

  it('maps backend problems to the fields they name and ignores the rest', () => {
    const error = new ApiError('validation', {
      status: 400,
      code: 'VALIDATION_FAILED',
      fieldErrors: [
        { field: 'registrationClosesAt', issue: 'Must not be after the start.' },
        { field: 'templateVersionId', issue: '' },
        { field: 'somethingElse', issue: 'x' },
      ],
    });
    expect(eventFieldErrorsFrom(error)).toEqual({
      registrationClosesAt: 'Must not be after the start.',
      templateVersionId: 'The server did not accept this value. Check it and try again.',
    });
  });
});

describe('slot form', () => {
  const slotForm = (changes = {}) => ({
    label: '',
    startsAt: '2027-01-15T10:00',
    endsAt: '2027-01-15T12:00',
    capacity: '500',
    ...changes,
  });

  it('accepts a slot inside the exam window with a positive whole capacity', () => {
    expect(validateSlotForm(slotForm(), EVENT, TZ, 100_000)).toEqual({});
  });

  it('keeps the slot inside the window and its end after its start', () => {
    expect(
      validateSlotForm(slotForm({ startsAt: '2027-01-15T08:00' }), EVENT, TZ, 100_000),
    ).toEqual({
      startsAt: 'The slot must start within the exam window.',
    });
    expect(
      validateSlotForm(slotForm({ endsAt: '2027-01-15T19:00' }), EVENT, TZ, 100_000).endsAt,
    ).toMatch(/within the exam window/);
    expect(
      validateSlotForm(slotForm({ endsAt: '2027-01-15T10:00' }), EVENT, TZ, 100_000).endsAt,
    ).toMatch(/after the start/);
  });

  it('needs a positive whole capacity within the limit', () => {
    for (const bad of ['', '0', '-3', '2.5', 'abc']) {
      expect(
        validateSlotForm(slotForm({ capacity: bad }), EVENT, TZ, 100_000).capacity,
      ).toBeDefined();
    }
    expect(validateSlotForm(slotForm({ capacity: '100001' }), EVENT, TZ, 100_000).capacity).toMatch(
      /cannot be more than 1,00,000/,
    );
  });

  it('sends only the changed fields of an edited slot', () => {
    const base = slotFormFrom(SLOT, TZ);
    expect(slotChanges(base, SLOT, TZ)).toEqual({});
    expect(slotChanges({ ...base, capacity: '120', label: '' }, SLOT, TZ)).toEqual({
      label: null,
      capacity: 120,
    });
    expect(slotInputFrom(slotForm({ label: ' Late ' }), TZ)).toEqual({
      label: 'Late',
      startsAt: '2027-01-15T10:00:00+05:30',
      endsAt: '2027-01-15T12:00:00+05:30',
      capacity: 500,
    });
  });
});

describe('reschedule form', () => {
  const change = (overrides: Partial<RescheduleForm>): RescheduleForm => ({
    ...rescheduleFormFrom(EVENT, TZ),
    reason: 'Venue changed',
    ...overrides,
  });

  it('starts from the saved schedule and needs a change and a reason', () => {
    expect(rescheduleFormFrom(EVENT, TZ)).toMatchObject({
      startsAt: '2027-01-15T09:00',
      slotHandling: 'KEEP',
      reason: '',
    });
    expect(validateReschedule(rescheduleFormFrom(EVENT, TZ), EVENT, TZ, 500)).toEqual({
      startsAt: 'Change at least one date or time.',
      reason: 'Enter the reason for the change.',
    });
  });

  it('applies the same date rules as the event form', () => {
    expect(
      validateReschedule(change({ endsAt: '2027-01-15T08:00' }), EVENT, TZ, 500).endsAt,
    ).toMatch(/after the start/);
    expect(
      validateReschedule(
        change({ startsAt: '2027-01-09T09:00', endsAt: '2027-01-09T18:00' }),
        EVENT,
        TZ,
        500,
      ).registrationClosesAt,
    ).toMatch(/cannot be after the exam starts/);
    expect(validateReschedule(change({ reason: 'x'.repeat(501) }), EVENT, TZ, 500).reason).toMatch(
      /at most 500/,
    );
  });

  it('sends only the instants that changed, with the saved update time', () => {
    const next = change({ startsAt: '2027-01-16T09:00', endsAt: '2027-01-16T18:00' });
    expect(changedInstants(next, EVENT, TZ)).toEqual(['startsAt', 'endsAt']);
    expect(rescheduleInputFrom({ ...next, slotHandling: 'SHIFT' }, EVENT, TZ)).toEqual({
      startsAt: '2027-01-16T09:00:00+05:30',
      endsAt: '2027-01-16T18:00:00+05:30',
      slotHandling: 'SHIFT',
      reason: 'Venue changed',
      expectedUpdatedAt: '2026-12-01T10:00:00.000Z',
    });
  });

  it('requires a reason to cancel', () => {
    expect(validateCancelReason('  ', 500)).toBeDefined();
    expect(validateCancelReason('Exam hall unavailable', 500)).toBeUndefined();
    expect(validateCancelReason('x'.repeat(501), 500)).toMatch(/at most 500/);
  });
});

describe('list query in the URL', () => {
  it('falls back to defaults for malformed parameters', () => {
    expect(
      readQuery(new URLSearchParams('page=-2&pageSize=7&sort=nope&phase=WHAT&categoryId=1&from=x')),
    ).toEqual(DEFAULT_QUERY);
  });

  it('round-trips search, filters, sort and page', () => {
    const query = {
      ...DEFAULT_QUERY,
      q: 'junior',
      categoryId: UUID,
      phase: 'REGISTRATION_OPEN' as const,
      from: '2027-01-01',
      to: '2027-01-31',
      page: 3,
      pageSize: 50,
      sort: { field: 'registrationClosesAt' as const, direction: 'asc' as const },
    };
    expect(readQuery(writeQuery(query))).toEqual(query);
    expect(hasFilters(query)).toBe(true);
    expect(hasFilters(DEFAULT_QUERY)).toBe(false);
  });

  it('drops a date range whose end is before its start', () => {
    expect(readQuery(new URLSearchParams('from=2027-02-01&to=2027-01-01')).from).toBeNull();
  });
});

describe('backend problems', () => {
  const failure = (
    code: string,
    kind: 'conflict' | 'validation' | 'unknown' = 'conflict',
    status = 409,
  ) => new ApiError(kind, { status, code });

  it('explains the cases of the contract in our own words', () => {
    expect(describeSchedulingFailure(failure('SLOT_FULL'), 'register')).toMatchObject({
      title: 'That slot just filled up',
      reload: true,
    });
    expect(describeSchedulingFailure(failure('SLOT_FULL'), 'assign').title).toBe(
      'The slot does not have room',
    );
    expect(describeSchedulingFailure(failure('REGISTRATION_CLOSED'), 'register').title).toBe(
      'Registration has closed',
    );
    expect(
      describeSchedulingFailure(failure('SLOT_CAPACITY_BELOW_ASSIGNED'), 'slot').message,
    ).toMatch(/cannot be lower than the number of students/);
    expect(describeSchedulingFailure(failure('SLOT_HAS_ASSIGNMENTS'), 'delete-slot').title).toBe(
      'This slot has students',
    );
    expect(
      describeSchedulingFailure(failure('RESCHEDULE_CONFLICTS_WITH_SLOTS'), 'reschedule'),
    ).toMatchObject({
      reload: false,
    });
  });

  it('treats a stale update as a reload and a lost connection as an unknown result', () => {
    expect(describeSchedulingFailure(failure('CONFLICT'), 'save')).toMatchObject({
      title: 'The event changed',
      reload: true,
    });
    const timeout = describeSchedulingFailure(new ApiError('timeout'), 'reschedule');
    expect(timeout).toMatchObject({ title: 'The result is unknown', reload: true });
    expect(describeSchedulingFailure(new ApiError('network'), 'load').title).toBe(
      'We could not load this',
    );
    expect(
      describeSchedulingFailure(new ApiError('forbidden', { status: 403 }), 'save').title,
    ).toBe('Not allowed');
    expect(
      describeSchedulingFailure(new ApiError('unauthorized', { status: 401 }), 'save').title,
    ).toBe('Your session has ended');
  });

  it('never shows backend text', () => {
    const error = new ApiError('server', { status: 500, cause: 'relation "x" does not exist' });
    expect(JSON.stringify(describeSchedulingFailure(error, 'save'))).not.toMatch(/relation/);
  });

  it('reads per-student reasons of a rejected assignment', () => {
    const error = new ApiError('validation', {
      status: 422,
      code: 'ASSIGNMENT_REJECTED',
      fieldErrors: [
        { field: `studentIds.${UUID}`, issue: 'ALREADY_ASSIGNED: Already has a slot.' },
        { field: 'studentIds.other', issue: 'plain text' },
        { field: 'slotId', issue: 'ignored' },
      ],
    });
    const found = assignmentRejections(error);
    expect(found.get(UUID)).toEqual({ code: 'ALREADY_ASSIGNED', text: 'Already has a slot.' });
    expect(found.get('other')).toEqual({ code: null, text: 'plain text' });
    expect(found.size).toBe(2);
    expect(parseIssue('OUT_OF_SCOPE: x')).toEqual({ code: 'OUT_OF_SCOPE', text: 'x' });
  });

  it('words notifications as queued, never delivered', () => {
    const text = queuedText(12, 3);
    expect(text).toMatch(/12 students and 3 schools were queued for notification/);
    expect(text).not.toMatch(/delivered|sent to/i);
    expect(queuedText(1, 1)).toMatch(/1 student and 1 school were queued/);
  });

  it('uses the ticket headline for each phase', () => {
    expect(HEADLINE.REGISTRATION_OPEN.label).toBe('Scheduled');
    expect(HEADLINE.IN_PROGRESS.label).toBe('In progress');
    expect(HEADLINE.CANCELLED.label).toBe('Cancelled');
    expect(HEADLINE.COMPLETED.label).toBe('Completed');
    expect(HEADLINE.DRAFT.label).toBe('Draft');
  });
});
