import { http } from '@/services/api/api-client';
import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import {
  EXAM_SCHEDULING_ENDPOINTS as ENDPOINTS,
  STUDENT_EXAM_EVENT_ENDPOINTS as STUDENT_ENDPOINTS,
} from '@/services/endpoints';
import {
  type AllocationMode,
  type AssignmentItem,
  type AssignmentPage,
  type AssignmentQuery,
  type AssignResult,
  type CancelResult,
  type EligibleStudent,
  type EligibleStudentPage,
  type EligibleStudentQuery,
  type EventAllowedActions,
  type EventInput,
  type EventPhase,
  type EventSlot,
  type EventUpdateInput,
  type ExamEvent,
  type ExamEventDetail,
  type ExamEventPage,
  type ExamEventQuery,
  type MoveResult,
  type MyRegistration,
  type QueuedNotifications,
  type RegistrationConfirmation,
  type RegistrationState,
  type RegistrationStatus,
  type RescheduleImpact,
  type RescheduleInput,
  type RescheduleResult,
  type ScheduleChange,
  type SchedulingOptions,
  type SlotInput,
  type SlotStatus,
  type StudentExamEvent,
  type StudentExamEventDetail,
  type StudentExamEventPage,
} from '@/types/exam-scheduling';

/*
 * Wire format of the oes-backend exam scheduling module (docs/exam-scheduling-api.md). This is
 * the only place that knows field names. A response that lacks a required value is a broken
 * response and becomes an ApiError: counts, phases and statuses are never guessed.
 */

export const ALLOCATION_MODES: readonly AllocationMode[] = ['ADMIN_ASSIGNED', 'SELF_SELECT'];
export const EVENT_PHASES: readonly EventPhase[] = [
  'DRAFT',
  'SCHEDULED',
  'REGISTRATION_OPEN',
  'REGISTRATION_CLOSED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
];
const REGISTRATION_STATES: readonly RegistrationState[] = [
  'NOT_YET_OPEN',
  'OPEN',
  'CLOSED',
  'CANCELLED',
  'UNAVAILABLE',
];
const SLOT_STATUSES: readonly SlotStatus[] = ['OPEN', 'FULL', 'CANCELLED'];
const REGISTRATION_STATUSES: readonly RegistrationStatus[] = [
  'CONFIRMED',
  'PENDING_PAYMENT',
  'CANCELLED',
];
const ASSIGNED_VIA = ['ADMIN', 'SCHOOL', 'STUDENT'] as const;

export const EXAM_SCHEDULING_QUERY_KEYS = {
  all: ['exam-scheduling'] as const,
  options: () => [...EXAM_SCHEDULING_QUERY_KEYS.all, 'options'] as const,
  lists: () => [...EXAM_SCHEDULING_QUERY_KEYS.all, 'list'] as const,
  list: (query: ExamEventQuery, timeZone: string) =>
    [...EXAM_SCHEDULING_QUERY_KEYS.lists(), query, timeZone] as const,
  detail: (id: string) => [...EXAM_SCHEDULING_QUERY_KEYS.all, 'detail', id] as const,
  eligible: (id: string, query: EligibleStudentQuery) =>
    [...EXAM_SCHEDULING_QUERY_KEYS.all, 'eligible', id, query] as const,
  assignments: (id: string, query?: AssignmentQuery) =>
    query
      ? ([...EXAM_SCHEDULING_QUERY_KEYS.all, 'assignments', id, query] as const)
      : ([...EXAM_SCHEDULING_QUERY_KEYS.all, 'assignments', id] as const),
  history: (id: string) => [...EXAM_SCHEDULING_QUERY_KEYS.all, 'history', id] as const,
};

export const STUDENT_EXAM_EVENT_QUERY_KEYS = {
  all: ['student-exam-events'] as const,
  lists: () => [...STUDENT_EXAM_EVENT_QUERY_KEYS.all, 'list'] as const,
  list: (page: number) => [...STUDENT_EXAM_EVENT_QUERY_KEYS.all, 'list', page] as const,
  detail: (id: string) => [...STUDENT_EXAM_EVENT_QUERY_KEYS.all, 'detail', id] as const,
};

const nullableCount = (value: unknown) =>
  value === null || value === undefined ? null : count(value);

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

/* ---------- Parsers ---------- */

function readTemplateLink(value: unknown): ExamEvent['templateVersion'] {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return {
    versionId: text(raw.versionId),
    templateId: text(raw.templateId),
    version: count(raw.version),
    name: text(raw.name),
    templateType: oneOf(raw.templateType, ['PRACTICE', 'ACTUAL'] as const),
    status: text(raw.status),
  };
}

function readAllowedActions(value: unknown): EventAllowedActions | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return {
    edit: bool(raw.edit),
    schedule: bool(raw.schedule),
    reschedule: bool(raw.reschedule),
    cancel: bool(raw.cancel),
    manageSlots: bool(raw.manageSlots),
    assign: bool(raw.assign),
  };
}

export function readEvent(value: unknown): ExamEvent {
  const raw = record(value);
  const category = record(raw.category);
  const level = record(raw.level);
  return {
    id: text(raw.id),
    code: text(raw.code),
    name: text(raw.name),
    status: text(raw.status),
    phase: oneOf(raw.phase, EVENT_PHASES),
    registrationState: oneOf(raw.registrationState, REGISTRATION_STATES),
    templateVersion: readTemplateLink(raw.templateVersion),
    category: { id: text(category.id), name: text(category.name) },
    level: { id: text(level.id), name: text(level.name), sequence: count(level.sequence) },
    startsAt: text(raw.startsAt),
    endsAt: text(raw.endsAt),
    registrationOpensAt: nullableText(raw.registrationOpensAt),
    registrationClosesAt: nullableText(raw.registrationClosesAt),
    allocationMode: oneOf(raw.allocationMode, ALLOCATION_MODES),
    durationMinutes: nullableCount(raw.durationMinutes),
    totalMarks: nullableNumber(raw.totalMarks),
    passMarks: nullableNumber(raw.passMarks),
    cancelledAt: nullableText(raw.cancelledAt),
    cancelReason: nullableText(raw.cancelReason),
    slotCount: count(raw.slotCount),
    availableSlotCount: count(raw.availableSlotCount),
    capacity: nullableCount(raw.capacity),
    registeredCount: nullableCount(raw.registeredCount),
    assignedCount: nullableCount(raw.assignedCount),
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
    allowedActions: readAllowedActions(raw.allowedActions),
  };
}

export function readSlot(value: unknown): EventSlot {
  const raw = record(value);
  return {
    id: text(raw.id),
    eventId: text(raw.eventId),
    label: nullableText(raw.label),
    startsAt: text(raw.startsAt),
    endsAt: text(raw.endsAt),
    capacity: count(raw.capacity),
    registeredCount: nullableCount(raw.registeredCount),
    remainingCapacity: count(raw.remainingCapacity),
    status: oneOf(raw.status, SLOT_STATUSES),
    updatedAt: nullableText(raw.updatedAt),
  };
}

export function readEventDetail(value: unknown): ExamEventDetail {
  return { ...readEvent(value), slots: list(record(value).slots).map(readSlot) };
}

function readNotifications(value: unknown): QueuedNotifications {
  const raw = record(value);
  return { students: count(raw.students), schools: count(raw.schools) };
}

export const parseEventPage = (payload: unknown): ExamEventPage =>
  parseEnvelope(payload, 'exam event list', (data) => ({
    items: list(data).map(readEvent),
    page: pageMeta(record(record(payload).meta).pagination),
  }));

export const parseEventDetail = (payload: unknown): ExamEventDetail =>
  parseEnvelope(payload, 'exam event', readEventDetail);

export function parseOptions(payload: unknown): SchedulingOptions {
  return parseEnvelope(payload, 'exam scheduling options', (data) => {
    const raw = record(data);
    const limits = record(raw.limits);
    return {
      categories: list(raw.categories).map((item) => {
        const category = record(item);
        return { id: text(category.id), name: text(category.name) };
      }),
      levels: list(raw.levels).map((item) => {
        const level = record(item);
        return { id: text(level.id), name: text(level.name), sequence: count(level.sequence) };
      }),
      allocationModes: list(raw.allocationModes).map((mode) => oneOf(mode, ALLOCATION_MODES)),
      phases: list(raw.phases).map((phase) => oneOf(phase, EVENT_PHASES)),
      timeZone: text(raw.timeZone),
      limits: {
        maxSlotCapacity: count(limits.maxSlotCapacity),
        maxAssignBatch: count(limits.maxAssignBatch),
        maxReasonLength: count(limits.maxReasonLength),
      },
    };
  });
}

function readImpact(value: unknown): RescheduleImpact {
  const raw = record(value);
  return {
    slotCount: count(raw.slotCount),
    shiftedSlotCount: count(raw.shiftedSlotCount),
    affectedStudents: count(raw.affectedStudents),
    affectedSchools: count(raw.affectedSchools),
    conflicts: list(raw.conflicts).map((item) => {
      const conflict = record(item);
      return {
        slotId: text(conflict.slotId),
        startsAt: text(conflict.startsAt),
        endsAt: text(conflict.endsAt),
        reason: text(conflict.reason),
      };
    }),
  };
}

export const parseRescheduleResult = (payload: unknown): RescheduleResult =>
  parseEnvelope(payload, 'reschedule', (data) => {
    const raw = record(data);
    return {
      applied: bool(raw.applied),
      valid: bool(raw.valid),
      event: readEventDetail(raw.event),
      impact: readImpact(raw.impact),
      notifications:
        raw.notifications === null || raw.notifications === undefined
          ? null
          : readNotifications(raw.notifications),
    };
  });

export const parseCancelResult = (payload: unknown): CancelResult =>
  parseEnvelope(payload, 'cancellation', (data) => {
    const raw = record(data);
    return {
      event: readEventDetail(raw.event),
      notifications: readNotifications(raw.notifications),
    };
  });

const readPerson = (value: unknown) => {
  const raw = record(value);
  return {
    id: text(raw.id),
    fullName: text(raw.fullName),
    grade: nullableCount(raw.grade),
  };
};

const readSchool = (value: unknown) => {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return { id: text(raw.id), name: text(raw.name) };
};

function readEligibility(value: unknown): EligibleStudent['eligibility'] {
  const raw = record(value);
  return { eligible: bool(raw.eligible), reason: nullableText(raw.reason) };
}

export const parseEligiblePage = (payload: unknown): EligibleStudentPage =>
  parseEnvelope(payload, 'eligible students', (data) => ({
    items: list(data).map((item): EligibleStudent => {
      const raw = record(item);
      const registration =
        raw.registration === null || raw.registration === undefined
          ? null
          : record(raw.registration);
      return {
        studentId: text(raw.studentId),
        fullName: text(raw.fullName),
        grade: nullableCount(raw.grade),
        school: readSchool(raw.school),
        registration: registration
          ? {
              registrationId: text(registration.registrationId),
              status: oneOf(registration.status, REGISTRATION_STATUSES),
              slotId: nullableText(registration.slotId),
            }
          : null,
        eligibility: readEligibility(raw.eligibility),
      };
    }),
    page: pageMeta(record(record(payload).meta).pagination),
  }));

function readAssignment(value: unknown): AssignmentItem {
  const raw = record(value);
  const slot =
    raw.slot === null || raw.slot === undefined
      ? null
      : (() => {
          const item = record(raw.slot);
          return {
            id: text(item.id),
            label: nullableText(item.label),
            startsAt: text(item.startsAt),
            endsAt: text(item.endsAt),
            status: oneOf(item.status, SLOT_STATUSES),
          };
        })();
  const via = nullableText(raw.assignedVia);
  return {
    registrationId: text(raw.registrationId),
    reference: text(raw.reference),
    student: readPerson(raw.student),
    school: readSchool(raw.school),
    status: oneOf(raw.status, REGISTRATION_STATUSES),
    slot,
    assignedAt: nullableText(raw.assignedAt),
    assignedVia: via === null ? null : oneOf(via, ASSIGNED_VIA),
  };
}

export const parseAssignmentPage = (payload: unknown): AssignmentPage =>
  parseEnvelope(payload, 'assignments', (data) => ({
    items: list(data).map(readAssignment),
    page: pageMeta(record(record(payload).meta).pagination),
  }));

export const parseAssignResult = (payload: unknown): AssignResult =>
  parseEnvelope(payload, 'assignment', (data) => {
    const raw = record(data);
    return {
      assigned: list(raw.assigned).map((item) => {
        const entry = record(item);
        return {
          registrationId: text(entry.registrationId),
          studentId: text(entry.studentId),
          reference: text(entry.reference),
        };
      }),
      slot: readSlot(raw.slot),
      notifications: readNotifications(raw.notifications),
    };
  });

export const parseMoveResult = (payload: unknown): MoveResult =>
  parseEnvelope(payload, 'move', (data) => {
    const raw = record(data);
    return {
      registration: readAssignment(raw.registration),
      slot: readSlot(raw.slot),
      notifications: readNotifications(raw.notifications),
    };
  });

function readChangeValues(value: unknown): Record<string, string | number | null> {
  if (value === null || value === undefined) return {};
  const result: Record<string, string | number | null> = {};
  for (const [key, entry] of Object.entries(record(value))) {
    if (typeof entry === 'string' || typeof entry === 'number' || entry === null) {
      result[key] = entry;
    }
  }
  return result;
}

export const parseHistory = (payload: unknown): ScheduleChange[] =>
  parseEnvelope(payload, 'schedule history', (data) =>
    list(data).map((item) => {
      const raw = record(item);
      return {
        id: text(raw.id),
        kind: text(raw.kind),
        changedAt: text(raw.changedAt),
        reason: nullableText(raw.reason),
        affectedStudents: count(raw.affectedStudents),
        before: readChangeValues(raw.before),
        after: readChangeValues(raw.after),
      };
    }),
  );

/* ---------- Student parsers ---------- */

function readEligibilityOf(raw: Record<string, unknown>) {
  return readEligibility(raw.eligibility);
}

function readMyRegistration(value: unknown): MyRegistration | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  const slot =
    raw.slot === null || raw.slot === undefined
      ? null
      : (() => {
          const item = record(raw.slot);
          return {
            id: text(item.id),
            label: nullableText(item.label),
            startsAt: text(item.startsAt),
            endsAt: text(item.endsAt),
            status: oneOf(item.status, SLOT_STATUSES),
          };
        })();
  return {
    registrationId: text(raw.registrationId),
    reference: text(raw.reference),
    status: oneOf(raw.status, REGISTRATION_STATUSES),
    slot,
    assignedAt: nullableText(raw.assignedAt),
  };
}

function readStudentEvent(value: unknown): StudentExamEvent {
  const raw = record(value);
  return {
    ...readEvent(value),
    eligibility: readEligibilityOf(raw),
    myRegistration: readMyRegistration(raw.myRegistration),
  };
}

export const parseStudentEvents = (payload: unknown): StudentExamEventPage =>
  parseEnvelope(payload, 'exam events', (data) => {
    const meta = record(payload).meta;
    return {
      items: list(data).map(readStudentEvent),
      page: meta === undefined ? null : pageMeta(record(meta).pagination),
    };
  });

export const parseStudentEventDetail = (payload: unknown): StudentExamEventDetail =>
  parseEnvelope(payload, 'exam event', (data) => ({
    ...readStudentEvent(data),
    slots: list(record(data).slots).map(readSlot),
  }));

export const parseRegistration = (payload: unknown): RegistrationConfirmation =>
  parseEnvelope(payload, 'registration', (data) => {
    const raw = record(data);
    return {
      registrationId: text(raw.registrationId),
      reference: text(raw.reference),
      status: oneOf(raw.status, REGISTRATION_STATUSES),
      confirmedAt: nullableText(raw.confirmedAt),
      eventName: text(record(raw.event).name),
      slot: readSlot(raw.slot),
    };
  });

/* ---------- Requests ---------- */

/** Query parameters of the list; the day range becomes instants in the organization's zone. */
export function eventListParams(
  query: ExamEventQuery,
  range: { from: string | null; to: string | null },
): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
    sort: `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`,
  };
  if (query.q.trim() !== '') params.q = query.q.trim();
  if (query.categoryId) params.categoryId = query.categoryId;
  if (query.examLevelId) params.examLevelId = query.examLevelId;
  if (query.phase) params.phase = query.phase;
  if (range.from) params.from = range.from;
  if (range.to) params.to = range.to;
  return params;
}

export function assignmentParams(query: AssignmentQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
    sort: `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`,
  };
  if (query.q.trim() !== '') params.q = query.q.trim();
  if (query.slotId) params.slotId = query.slotId;
  if (query.status) params.status = query.status;
  if (query.schoolId) params.schoolId = query.schoolId;
  return params;
}

export function eligibleParams(query: EligibleStudentQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
  };
  if (query.q.trim() !== '') params.q = query.q.trim();
  if (query.schoolId) params.schoolId = query.schoolId;
  return params;
}

/** Exactly the supported request fields, so nothing unsupported is ever sent. */
function eventBody(input: EventUpdateInput): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  const keys = [
    'name',
    'templateVersionId',
    'categoryId',
    'examLevelId',
    'startsAt',
    'endsAt',
    'registrationOpensAt',
    'registrationClosesAt',
    'allocationMode',
  ] as const;
  for (const key of keys) {
    if (input[key] !== undefined) body[key] = input[key];
  }
  return body;
}

/**
 * Exam scheduling for admins. Every call throws ApiError on failure. Write responses are only
 * used where the answer is the point (reschedule impact, queued notifications, the new id);
 * otherwise the hooks re-read the event, which is the only source of truth.
 */
export const examSchedulingService = {
  async fetchOptions(signal?: AbortSignal): Promise<SchedulingOptions> {
    return parseOptions(await http.get<unknown>(ENDPOINTS.options, { signal }));
  },

  async fetchEvents(
    query: ExamEventQuery,
    range: { from: string | null; to: string | null },
    signal?: AbortSignal,
  ): Promise<ExamEventPage> {
    return parseEventPage(
      await http.get<unknown>(ENDPOINTS.events, { signal, params: eventListParams(query, range) }),
    );
  },

  async fetchEvent(id: string, signal?: AbortSignal): Promise<ExamEventDetail> {
    return parseEventDetail(await http.get<unknown>(ENDPOINTS.event(id), { signal }));
  },

  /** The created draft's id; the page then opens it and reads it from the server. */
  async createEvent(input: EventInput): Promise<{ id: string }> {
    const payload = await http.post<unknown>(ENDPOINTS.events, eventBody(input));
    return parseEnvelope(payload, 'created exam event', (data) => ({ id: text(record(data).id) }));
  },

  async updateEvent(id: string, input: EventUpdateInput, expectedUpdatedAt: string): Promise<void> {
    await http.put<unknown>(ENDPOINTS.event(id), { ...eventBody(input), expectedUpdatedAt });
  },

  async scheduleEvent(id: string, expectedUpdatedAt: string): Promise<void> {
    await http.post<unknown>(ENDPOINTS.schedule(id), { expectedUpdatedAt });
  },

  async reschedule(
    id: string,
    input: RescheduleInput,
    preview: boolean,
  ): Promise<RescheduleResult> {
    return parseRescheduleResult(
      await http.post<unknown>(ENDPOINTS.reschedule(id), {
        ...(input.startsAt !== undefined ? { startsAt: input.startsAt } : {}),
        ...(input.endsAt !== undefined ? { endsAt: input.endsAt } : {}),
        ...(input.registrationClosesAt !== undefined
          ? { registrationClosesAt: input.registrationClosesAt }
          : {}),
        ...(input.registrationOpensAt !== undefined
          ? { registrationOpensAt: input.registrationOpensAt }
          : {}),
        slotHandling: input.slotHandling,
        reason: input.reason,
        expectedUpdatedAt: input.expectedUpdatedAt,
        ...(preview ? { preview: true } : {}),
      }),
    );
  },

  async cancelEvent(
    id: string,
    input: { reason: string; expectedUpdatedAt: string },
  ): Promise<CancelResult> {
    return parseCancelResult(
      await http.post<unknown>(ENDPOINTS.cancel(id), {
        reason: input.reason,
        expectedUpdatedAt: input.expectedUpdatedAt,
      }),
    );
  },

  async createSlot(id: string, input: SlotInput): Promise<EventSlot> {
    const payload = await http.post<unknown>(ENDPOINTS.slots(id), input);
    return parseEnvelope(payload, 'slot', readSlot);
  },

  async updateSlot(
    id: string,
    slotId: string,
    input: Partial<SlotInput>,
    expectedUpdatedAt: string,
  ): Promise<void> {
    await http.put<unknown>(ENDPOINTS.slot(id, slotId), { ...input, expectedUpdatedAt });
  },

  async deleteSlot(id: string, slotId: string): Promise<void> {
    await http.delete<unknown>(ENDPOINTS.slot(id, slotId));
  },

  async fetchEligibleStudents(
    id: string,
    query: EligibleStudentQuery,
    signal?: AbortSignal,
  ): Promise<EligibleStudentPage> {
    return parseEligiblePage(
      await http.get<unknown>(ENDPOINTS.eligibleStudents(id), {
        signal,
        params: eligibleParams(query),
      }),
    );
  },

  async assignStudents(
    id: string,
    slotId: string,
    studentIds: readonly string[],
  ): Promise<AssignResult> {
    return parseAssignResult(
      await http.post<unknown>(ENDPOINTS.assign(id, slotId), { studentIds }),
    );
  },

  async moveAssignment(id: string, registrationId: string, slotId: string): Promise<MoveResult> {
    return parseMoveResult(
      await http.post<unknown>(ENDPOINTS.moveAssignment(id, registrationId), { slotId }),
    );
  },

  async fetchAssignments(
    id: string,
    query: AssignmentQuery,
    signal?: AbortSignal,
  ): Promise<AssignmentPage> {
    return parseAssignmentPage(
      await http.get<unknown>(ENDPOINTS.assignments(id), {
        signal,
        params: assignmentParams(query),
      }),
    );
  },

  async fetchHistory(id: string, signal?: AbortSignal): Promise<ScheduleChange[]> {
    return parseHistory(await http.get<unknown>(ENDPOINTS.history(id), { signal }));
  },
};

/** Exam events as the signed-in student sees them. */
export const studentExamEventService = {
  async fetchEvents(
    query: { page: number; pageSize: number },
    signal?: AbortSignal,
  ): Promise<StudentExamEventPage> {
    return parseStudentEvents(
      await http.get<unknown>(STUDENT_ENDPOINTS.events, {
        signal,
        params: { page: String(query.page), pageSize: String(query.pageSize) },
      }),
    );
  },

  async fetchEvent(id: string, signal?: AbortSignal): Promise<StudentExamEventDetail> {
    return parseStudentEventDetail(
      await http.get<unknown>(STUDENT_ENDPOINTS.event(id), { signal }),
    );
  },

  /** Self-selects a slot. Viewing a slot never reserves it; only this call does. */
  async register(id: string, slotId: string): Promise<RegistrationConfirmation> {
    return parseRegistration(await http.post<unknown>(STUDENT_ENDPOINTS.register(id), { slotId }));
  },
};
