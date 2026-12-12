import { afterEach, describe, expect, it, vi } from 'vitest';

import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';

import {
  examSchedulingService,
  parseAssignmentPage,
  parseCancelResult,
  parseEligiblePage,
  parseEventDetail,
  parseEventPage,
  parseHistory,
  parseOptions,
  parseRegistration,
  parseRescheduleResult,
  parseStudentEventDetail,
  parseStudentEvents,
  studentExamEventService,
} from './exam-scheduling-service';

const EVENT = {
  id: 'ev-1',
  code: 'EV-20270115-AB12',
  name: 'Level 1 Junior 2027',
  status: 'PUBLISHED',
  phase: 'REGISTRATION_OPEN',
  registrationState: 'OPEN',
  templateVersion: {
    versionId: 'ver-1',
    templateId: 'tpl-1',
    version: 2,
    name: 'Junior Level 1',
    templateType: 'ACTUAL',
    status: 'PUBLISHED',
  },
  category: { id: 'cat-1', name: 'Junior' },
  level: { id: 'lvl-1', name: 'Level 1', sequence: 1 },
  startsAt: '2027-01-15T09:00:00+05:30',
  endsAt: '2027-01-15T18:00:00+05:30',
  registrationOpensAt: null,
  registrationClosesAt: '2027-01-10T23:59:00+05:30',
  allocationMode: 'SELF_SELECT',
  durationMinutes: 60,
  totalMarks: 70,
  passMarks: 28,
  cancelledAt: null,
  cancelReason: null,
  slotCount: 1,
  capacity: 1000,
  registeredCount: 1000,
  assignedCount: 990,
  availableSlotCount: 0,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-02T10:00:00.000Z',
  allowedActions: {
    edit: false,
    schedule: false,
    reschedule: true,
    cancel: true,
    manageSlots: true,
    assign: true,
  },
};
const SLOT = {
  id: 'slot-1',
  eventId: 'ev-1',
  label: 'Morning',
  startsAt: '2027-01-15T09:00:00+05:30',
  endsAt: '2027-01-15T12:00:00+05:30',
  capacity: 1000,
  registeredCount: 1000,
  remainingCapacity: 0,
  status: 'FULL',
  updatedAt: '2026-12-02T10:00:00.000Z',
};
const META = { pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 } };
const DETAIL = { ...EVENT, slots: [SLOT] };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('exam event parsers', () => {
  it('reads an event page with the server-derived phase, counts and allowed actions', () => {
    const page = parseEventPage({ data: [EVENT], meta: META });
    expect(page.page.totalItems).toBe(1);
    expect(page.items[0]).toMatchObject({
      id: 'ev-1',
      phase: 'REGISTRATION_OPEN',
      registrationState: 'OPEN',
      capacity: 1000,
      registeredCount: 1000,
      templateVersion: { version: 2, name: 'Junior Level 1' },
      allowedActions: { reschedule: true, edit: false },
    });
  });

  it('reads the slots of an event and keeps the backend availability numbers', () => {
    const detail = parseEventDetail({ data: DETAIL });
    expect(detail.slots[0]).toMatchObject({
      capacity: 1000,
      registeredCount: 1000,
      remainingCapacity: 0,
      status: 'FULL',
    });
  });

  it('accepts an exam without a template', () => {
    expect(
      parseEventDetail({ data: { ...DETAIL, templateVersion: null } }).templateVersion,
    ).toBeNull();
  });

  it('rejects a response with an unknown phase or a missing count instead of guessing', () => {
    expect(() => parseEventDetail({ data: { ...DETAIL, phase: 'WHATEVER' } })).toThrow(ApiError);
    expect(() => parseEventDetail({ data: { ...DETAIL, slotCount: undefined } })).toThrow(ApiError);
    expect(() => parseEventDetail({ data: { ...DETAIL, slots: undefined } })).toThrow(ApiError);
    expect(() => parseEventPage({ data: [EVENT] })).toThrow(ApiError);
  });

  it('reads the scheduling options', () => {
    const options = parseOptions({
      data: {
        categories: [{ id: 'c', name: 'Junior' }],
        levels: [{ id: 'l', name: 'Level 1', sequence: 1 }],
        allocationModes: ['ADMIN_ASSIGNED', 'SELF_SELECT'],
        phases: ['DRAFT', 'CANCELLED'],
        timeZone: 'Asia/Kolkata',
        limits: { maxSlotCapacity: 100000, maxAssignBatch: 500, maxReasonLength: 500 },
      },
    });
    expect(options.timeZone).toBe('Asia/Kolkata');
    expect(options.limits.maxAssignBatch).toBe(500);
    expect(() =>
      parseOptions({ data: { categories: [], levels: [], allocationModes: ['NOPE'], phases: [] } }),
    ).toThrow(ApiError);
  });

  it('reads a reschedule preview and result', () => {
    const impact = {
      slotCount: 1,
      shiftedSlotCount: 0,
      affectedStudents: 12,
      affectedSchools: 3,
      conflicts: [
        {
          slotId: 'slot-1',
          startsAt: SLOT.startsAt,
          endsAt: SLOT.endsAt,
          reason: 'Ends after the window.',
        },
      ],
    };
    const preview = parseRescheduleResult({
      data: { applied: false, valid: false, event: DETAIL, impact, notifications: null },
    });
    expect(preview).toMatchObject({ applied: false, valid: false, notifications: null });
    expect(preview.impact.conflicts[0]?.reason).toBe('Ends after the window.');
    const done = parseRescheduleResult({
      data: {
        applied: true,
        valid: true,
        event: DETAIL,
        impact: { ...impact, conflicts: [] },
        notifications: { students: 12, schools: 3 },
      },
    });
    expect(done.notifications).toEqual({ students: 12, schools: 3 });
  });

  it('reads a cancellation with its queued notification counts', () => {
    expect(
      parseCancelResult({
        data: { event: DETAIL, notifications: { students: 5, schools: 2 } },
      }).notifications,
    ).toEqual({ students: 5, schools: 2 });
    expect(() => parseCancelResult({ data: { event: DETAIL } })).toThrow(ApiError);
  });

  it('reads eligible students without contact details', () => {
    const page = parseEligiblePage({
      data: [
        {
          studentId: 'st-1',
          fullName: 'Kavya Rao',
          grade: 5,
          school: { id: 'sc-1', name: 'Sample School' },
          registration: { registrationId: 'r-1', status: 'CONFIRMED', slotId: null },
          eligibility: { eligible: false, reason: 'ALREADY_ASSIGNED' },
        },
      ],
      meta: META,
    });
    expect(page.items[0]).toMatchObject({
      studentId: 'st-1',
      eligibility: { eligible: false, reason: 'ALREADY_ASSIGNED' },
    });
    expect(Object.keys(page.items[0] ?? {})).not.toContain('email');
  });

  it('reads assignments, with and without a slot', () => {
    const page = parseAssignmentPage({
      data: [
        {
          registrationId: 'r-1',
          reference: 'REG-1A2B3C4D',
          student: { id: 'st-1', fullName: 'Kavya Rao', grade: 5 },
          school: null,
          status: 'PENDING_PAYMENT',
          slot: {
            id: 'slot-1',
            label: null,
            startsAt: SLOT.startsAt,
            endsAt: SLOT.endsAt,
            status: 'OPEN',
          },
          assignedAt: '2026-12-03T10:00:00.000Z',
          assignedVia: 'SCHOOL',
        },
        {
          registrationId: 'r-2',
          reference: 'REG-2',
          student: { id: 'st-2', fullName: 'Arjun Das', grade: null },
          school: null,
          status: 'CONFIRMED',
          slot: null,
          assignedAt: null,
          assignedVia: null,
        },
      ],
      meta: META,
    });
    expect(page.items[0]?.assignedVia).toBe('SCHOOL');
    expect(page.items[1]?.slot).toBeNull();
  });

  it('reads the schedule history and keeps only simple before/after values', () => {
    const [change] = parseHistory({
      data: [
        {
          id: 'h-1',
          kind: 'RESCHEDULED',
          changedAt: '2026-12-03T10:00:00.000Z',
          reason: 'Venue',
          affectedStudents: 4,
          before: { startsAt: '2027-01-15T09:00:00+05:30', nested: { a: 1 } },
          after: { startsAt: '2027-01-16T09:00:00+05:30' },
        },
      ],
    });
    expect(change?.before).toEqual({ startsAt: '2027-01-15T09:00:00+05:30' });
  });

  it('reads the student views', () => {
    const mine = {
      registrationId: 'r-1',
      reference: 'REG-1A2B3C4D',
      status: 'CONFIRMED',
      slot: {
        id: 'slot-1',
        label: 'Morning',
        startsAt: SLOT.startsAt,
        endsAt: SLOT.endsAt,
        status: 'OPEN',
      },
      assignedAt: '2026-12-03T10:00:00.000Z',
    };
    const studentEvent = {
      ...EVENT,
      allowedActions: undefined,
      capacity: undefined,
      registeredCount: undefined,
      assignedCount: undefined,
      eligibility: { eligible: true, reason: null },
      myRegistration: mine,
    };
    const list = parseStudentEvents({ data: [studentEvent], meta: META });
    expect(list.page?.totalItems).toBe(1);
    expect(parseStudentEvents({ data: [] }).page).toBeNull();
    expect(list.items[0]).toMatchObject({
      capacity: null,
      registeredCount: null,
      allowedActions: null,
      myRegistration: { reference: 'REG-1A2B3C4D' },
    });
    const detail = parseStudentEventDetail({
      data: {
        ...studentEvent,
        slots: [{ ...SLOT, registeredCount: undefined, updatedAt: undefined }],
      },
    });
    expect(detail.slots[0]).toMatchObject({ registeredCount: null, remainingCapacity: 0 });
  });

  it('reads a registration confirmation', () => {
    expect(
      parseRegistration({
        data: {
          registrationId: 'r-1',
          reference: 'REG-1A2B3C4D',
          status: 'CONFIRMED',
          confirmedAt: '2026-12-03T10:00:00.000Z',
          event: { name: 'Level 1 Junior 2027' },
          slot: SLOT,
        },
      }),
    ).toMatchObject({ reference: 'REG-1A2B3C4D', eventName: 'Level 1 Junior 2027' });
  });
});

describe('exam scheduling requests', () => {
  it('lists with the sort, filters and the day range as instants', async () => {
    const get = vi.spyOn(http, 'get').mockResolvedValue({ data: [], meta: META });
    await examSchedulingService.fetchEvents(
      {
        q: ' junior ',
        categoryId: 'cat-1',
        examLevelId: null,
        phase: 'CANCELLED',
        from: '2027-01-01',
        to: '2027-01-31',
        page: 2,
        pageSize: 10,
        sort: { field: 'startsAt', direction: 'desc' },
      },
      { from: '2027-01-01T00:00:00+05:30', to: '2027-01-31T23:59:00+05:30' },
    );
    expect(get).toHaveBeenCalledWith('/admin/exam-events', {
      signal: undefined,
      params: {
        page: '2',
        pageSize: '10',
        sort: '-startsAt',
        q: 'junior',
        categoryId: 'cat-1',
        phase: 'CANCELLED',
        from: '2027-01-01T00:00:00+05:30',
        to: '2027-01-31T23:59:00+05:30',
      },
    });
  });

  it('sends only the supported event fields, and the stale-update guard', async () => {
    const put = vi.spyOn(http, 'put').mockResolvedValue(undefined);
    await examSchedulingService.updateEvent(
      'ev-1',
      { name: 'New name' },
      '2026-12-02T10:00:00.000Z',
    );
    expect(put).toHaveBeenCalledWith('/admin/exam-events/ev-1', {
      name: 'New name',
      expectedUpdatedAt: '2026-12-02T10:00:00.000Z',
    });
  });

  it('asks for a preview only when told to', async () => {
    const post = vi.spyOn(http, 'post').mockResolvedValue({
      data: {
        applied: false,
        valid: true,
        event: DETAIL,
        impact: {
          slotCount: 0,
          shiftedSlotCount: 0,
          affectedStudents: 0,
          affectedSchools: 0,
          conflicts: [],
        },
        notifications: null,
      },
    });
    const input = {
      startsAt: '2027-01-16T09:00:00+05:30',
      slotHandling: 'KEEP' as const,
      reason: 'Venue',
      expectedUpdatedAt: '2026-12-02T10:00:00.000Z',
    };
    await examSchedulingService.reschedule('ev-1', input, true);
    expect(post).toHaveBeenLastCalledWith('/admin/exam-events/ev-1/reschedule', {
      ...input,
      preview: true,
    });
    await examSchedulingService.reschedule('ev-1', input, false);
    expect(post).toHaveBeenLastCalledWith('/admin/exam-events/ev-1/reschedule', input);
  });

  it('pages the student list', async () => {
    const get = vi.spyOn(http, 'get').mockResolvedValue({ data: [], meta: META });
    await studentExamEventService.fetchEvents({ page: 3, pageSize: 20 });
    expect(get).toHaveBeenCalledWith('/student/exam-events', {
      signal: undefined,
      params: { page: '3', pageSize: '20' },
    });
  });

  it('assigns by slot and registers by event', async () => {
    const post = vi.spyOn(http, 'post').mockResolvedValue({
      data: {
        assigned: [],
        slot: SLOT,
        notifications: { students: 0, schools: 0 },
      },
    });
    await examSchedulingService.assignStudents('ev-1', 'slot-1', ['st-1', 'st-2']);
    expect(post).toHaveBeenCalledWith('/admin/exam-events/ev-1/slots/slot-1/assignments', {
      studentIds: ['st-1', 'st-2'],
    });
    post.mockResolvedValue({
      data: {
        registrationId: 'r-1',
        reference: 'REG-1',
        status: 'CONFIRMED',
        confirmedAt: null,
        event: { name: 'E' },
        slot: SLOT,
      },
    });
    await studentExamEventService.register('ev-1', 'slot-1');
    expect(post).toHaveBeenLastCalledWith('/student/exam-events/ev-1/registration', {
      slotId: 'slot-1',
    });
  });
});
