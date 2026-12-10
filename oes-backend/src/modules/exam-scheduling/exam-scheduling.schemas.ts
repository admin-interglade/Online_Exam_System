import { z } from 'zod';

import { paginationQuerySchema, sortQuerySchema } from '../../common/http/pagination.js';
import { isoDateTimeSchema, text } from '../../common/validation/schemas.js';

import {
  ALLOCATION_MODES,
  ELIGIBILITY_REASONS,
  PHASES,
  REGISTRATION_STATES,
  SCHEDULING_LIMITS,
  SLOT_STATUSES,
} from './exam-scheduling.rules.js';
import { SCHEDULE_CHANGE_KINDS } from './exam-scheduling.tables.js';

/** API contract of exam scheduling (docs/exam-scheduling-api.md). */

const instant = z.iso.datetime({ offset: true });
const allocationMode = z.enum(ALLOCATION_MODES);
const registrationStatus = z.enum(['PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED']);
const reasonText = text(SCHEDULING_LIMITS.maxReasonLength);

/* ---------- Params and queries ---------- */

export const eventParamsSchema = z.object({ id: z.uuid() });
export const slotParamsSchema = z.object({ id: z.uuid(), slotId: z.uuid() });
export const registrationParamsSchema = z.object({ id: z.uuid(), registrationId: z.uuid() });

export const EVENT_SORT_FIELDS = ['name', 'startsAt', 'registrationClosesAt', 'createdAt'] as const;
export type EventSortField = (typeof EVENT_SORT_FIELDS)[number];

export const listEventsQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  categoryId: z.uuid().optional(),
  examLevelId: z.uuid().optional(),
  phase: z.enum(PHASES).optional(),
  from: isoDateTimeSchema.optional(),
  to: isoDateTimeSchema.optional(),
  sort: sortQuerySchema(EVENT_SORT_FIELDS, '-startsAt'),
});
export type ListEventsQuery = z.infer<typeof listEventsQuerySchema>;

export const eligibleStudentsQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  schoolId: z.uuid().optional(),
});
export type EligibleStudentsQuery = z.infer<typeof eligibleStudentsQuerySchema>;

export const ASSIGNMENT_SORT_FIELDS = ['studentName', 'assignedAt'] as const;
export type AssignmentSortField = (typeof ASSIGNMENT_SORT_FIELDS)[number];

export const listAssignmentsQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  slotId: z.uuid().optional(),
  status: registrationStatus.optional(),
  schoolId: z.uuid().optional(),
  sort: sortQuerySchema(ASSIGNMENT_SORT_FIELDS, '-assignedAt'),
});
export type ListAssignmentsQuery = z.infer<typeof listAssignmentsQuerySchema>;

export const studentEventsQuerySchema = paginationQuerySchema;
export type StudentEventsQuery = z.infer<typeof studentEventsQuerySchema>;

/* ---------- Request bodies ---------- */

const eventCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,49}$/, { error: 'use letters, digits, - and _ (max 50)' });

export const createEventBodySchema = z
  .strictObject({
    name: text(SCHEDULING_LIMITS.maxNameLength),
    code: eventCode.optional(),
    templateVersionId: z.uuid(),
    categoryId: z.uuid(),
    examLevelId: z.uuid(),
    startsAt: instant,
    endsAt: instant,
    registrationOpensAt: instant.nullable().optional(),
    registrationClosesAt: instant,
    allocationMode,
  })
  .meta({ id: 'CreateExamEvent' });
export type CreateEventBody = z.infer<typeof createEventBodySchema>;

export const updateEventBodySchema = z
  .strictObject({
    name: text(SCHEDULING_LIMITS.maxNameLength),
    templateVersionId: z.uuid(),
    categoryId: z.uuid(),
    examLevelId: z.uuid(),
    startsAt: instant,
    endsAt: instant,
    registrationOpensAt: instant.nullable(),
    registrationClosesAt: instant,
    allocationMode,
    expectedUpdatedAt: instant,
  })
  .partial()
  .refine((body) => Object.keys(body).filter((key) => key !== 'expectedUpdatedAt').length > 0, {
    error: 'Change at least one field.',
  })
  .meta({ id: 'UpdateExamEvent' });
export type UpdateEventBody = z.infer<typeof updateEventBodySchema>;

export const scheduleEventBodySchema = z.strictObject({ expectedUpdatedAt: instant });

export const rescheduleBodySchema = z
  .strictObject({
    startsAt: instant.optional(),
    endsAt: instant.optional(),
    registrationClosesAt: instant.optional(),
    registrationOpensAt: instant.nullable().optional(),
    slotHandling: z.enum(['KEEP', 'SHIFT']),
    reason: reasonText,
    expectedUpdatedAt: instant,
    preview: z.boolean().optional(),
  })
  .refine(
    (body) =>
      body.startsAt !== undefined ||
      body.endsAt !== undefined ||
      body.registrationClosesAt !== undefined ||
      body.registrationOpensAt !== undefined,
    { error: 'Change at least one date.', path: ['startsAt'] },
  )
  .meta({ id: 'RescheduleExamEvent' });
export type RescheduleBody = z.infer<typeof rescheduleBodySchema>;

export const cancelBodySchema = z
  .strictObject({ reason: reasonText, expectedUpdatedAt: instant })
  .meta({ id: 'CancelExamEvent' });
export type CancelBody = z.infer<typeof cancelBodySchema>;

const capacity = z.number().max(10_000_000);

export const createSlotBodySchema = z
  .strictObject({
    label: text(SCHEDULING_LIMITS.maxSlotLabelLength).nullable().optional(),
    startsAt: instant,
    endsAt: instant,
    capacity,
  })
  .meta({ id: 'CreateExamSlot' });
export type CreateSlotBody = z.infer<typeof createSlotBodySchema>;

export const updateSlotBodySchema = z
  .strictObject({
    label: text(SCHEDULING_LIMITS.maxSlotLabelLength).nullable(),
    startsAt: instant,
    endsAt: instant,
    capacity,
    expectedUpdatedAt: instant,
  })
  .partial()
  .refine((body) => Object.keys(body).filter((key) => key !== 'expectedUpdatedAt').length > 0, {
    error: 'Change at least one field.',
  })
  .meta({ id: 'UpdateExamSlot' });
export type UpdateSlotBody = z.infer<typeof updateSlotBodySchema>;

export const assignBodySchema = z
  .strictObject({
    studentIds: z.array(z.uuid()).min(1).max(SCHEDULING_LIMITS.maxAssignBatch),
  })
  .refine((body) => new Set(body.studentIds).size === body.studentIds.length, {
    error: 'List each student once.',
    path: ['studentIds'],
  })
  .meta({ id: 'AssignStudentsToSlot' });
export type AssignBody = z.infer<typeof assignBodySchema>;

export const moveBodySchema = z.strictObject({ slotId: z.uuid() }).meta({ id: 'MoveAssignment' });
export type MoveBody = z.infer<typeof moveBodySchema>;

export const selectSlotBodySchema = z
  .strictObject({ slotId: z.uuid() })
  .meta({ id: 'SelectExamSlot' });
export type SelectSlotBody = z.infer<typeof selectSlotBodySchema>;

/* ---------- Responses ---------- */

export const slotSchema = z
  .object({
    id: z.uuid(),
    eventId: z.uuid(),
    label: z.string().nullable(),
    startsAt: instant,
    endsAt: instant,
    capacity: z.number().int(),
    registeredCount: z.number().int(),
    remainingCapacity: z.number().int(),
    status: z.enum(SLOT_STATUSES),
    updatedAt: instant,
  })
  .meta({ id: 'ExamSlot' });
export type SlotDto = z.infer<typeof slotSchema>;

export const studentSlotSchema = slotSchema
  .omit({ registeredCount: true, updatedAt: true })
  .meta({ id: 'ExamSlotStudentView' });
export type StudentSlotDto = z.infer<typeof studentSlotSchema>;

const templateVersionSchema = z
  .object({
    versionId: z.uuid(),
    templateId: z.uuid(),
    version: z.number().int(),
    name: z.string(),
    templateType: z.enum(['PRACTICE', 'ACTUAL']),
    status: z.enum(['DRAFT', 'PUBLISHED']),
  })
  .nullable();

const eventBase = {
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  status: z.string(),
  phase: z.enum(PHASES),
  registrationState: z.enum(REGISTRATION_STATES),
  templateVersion: templateVersionSchema,
  category: z.object({ id: z.uuid(), name: z.string() }),
  level: z.object({ id: z.uuid(), name: z.string(), sequence: z.number().int() }),
  startsAt: instant.nullable(),
  endsAt: instant.nullable(),
  registrationOpensAt: instant.nullable(),
  registrationClosesAt: instant.nullable(),
  allocationMode,
  durationMinutes: z.number().int(),
  totalMarks: z.number(),
  passMarks: z.number().nullable(),
  cancelledAt: instant.nullable(),
  cancelReason: z.string().nullable(),
  slotCount: z.number().int(),
  availableSlotCount: z.number().int(),
  createdAt: instant,
  updatedAt: instant,
};

export const eventSchema = z
  .object({
    ...eventBase,
    capacity: z.number().int(),
    registeredCount: z.number().int(),
    assignedCount: z.number().int(),
    allowedActions: z.object({
      edit: z.boolean(),
      schedule: z.boolean(),
      reschedule: z.boolean(),
      cancel: z.boolean(),
      manageSlots: z.boolean(),
      assign: z.boolean(),
    }),
  })
  .meta({ id: 'ExamEvent' });
export type EventDto = z.infer<typeof eventSchema>;

export const eventDetailSchema = eventSchema
  .extend({ slots: z.array(slotSchema) })
  .meta({ id: 'ExamEventDetail' });
export type EventDetailDto = z.infer<typeof eventDetailSchema>;

const eligibilitySchema = z.object({
  eligible: z.boolean(),
  reason: z.enum(ELIGIBILITY_REASONS).nullable(),
});

const myRegistrationSchema = z
  .object({
    registrationId: z.uuid(),
    reference: z.string(),
    status: registrationStatus,
    slot: studentSlotSchema.nullable(),
    assignedAt: instant.nullable(),
  })
  .nullable();

export const studentEventSchema = z
  .object({
    ...eventBase,
    eligibility: eligibilitySchema,
    myRegistration: myRegistrationSchema,
  })
  .meta({ id: 'StudentExamEvent' });
export type StudentEventDto = z.infer<typeof studentEventSchema>;

export const studentEventDetailSchema = studentEventSchema
  .extend({ slots: z.array(studentSlotSchema) })
  .meta({ id: 'StudentExamEventDetail' });
export type StudentEventDetailDto = z.infer<typeof studentEventDetailSchema>;

export const notificationCountsSchema = z.object({
  students: z.number().int(),
  schools: z.number().int(),
});
export type NotificationCounts = z.infer<typeof notificationCountsSchema>;

export const rescheduleResultSchema = z
  .object({
    applied: z.boolean(),
    valid: z.boolean(),
    event: eventDetailSchema,
    impact: z.object({
      slotCount: z.number().int(),
      shiftedSlotCount: z.number().int(),
      affectedStudents: z.number().int(),
      affectedSchools: z.number().int(),
      conflicts: z.array(
        z.object({ slotId: z.uuid(), startsAt: instant, endsAt: instant, reason: z.string() }),
      ),
    }),
    notifications: notificationCountsSchema.nullable(),
  })
  .meta({ id: 'RescheduleExamEventResult' });
export type RescheduleResultDto = z.infer<typeof rescheduleResultSchema>;

export const cancelResultSchema = z
  .object({ event: eventDetailSchema, notifications: notificationCountsSchema })
  .meta({ id: 'CancelExamEventResult' });
export type CancelResultDto = z.infer<typeof cancelResultSchema>;

export const eligibleStudentSchema = z
  .object({
    studentId: z.uuid(),
    fullName: z.string(),
    grade: z.number().int(),
    school: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    registration: z
      .object({
        registrationId: z.uuid(),
        status: registrationStatus,
        slotId: z.uuid().nullable(),
      })
      .nullable(),
    eligibility: eligibilitySchema,
  })
  .meta({ id: 'ExamEventCandidate' });
export type EligibleStudentDto = z.infer<typeof eligibleStudentSchema>;

export const assignmentItemSchema = z
  .object({
    registrationId: z.uuid(),
    reference: z.string(),
    student: z.object({ id: z.uuid(), fullName: z.string(), grade: z.number().int() }),
    school: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    status: registrationStatus,
    slot: z
      .object({
        id: z.uuid(),
        label: z.string().nullable(),
        startsAt: instant,
        endsAt: instant,
        status: z.enum(SLOT_STATUSES),
      })
      .nullable(),
    assignedAt: instant.nullable(),
    assignedVia: z.enum(['ADMIN', 'SCHOOL', 'STUDENT']).nullable(),
  })
  .meta({ id: 'ExamEventAssignment' });
export type AssignmentItemDto = z.infer<typeof assignmentItemSchema>;

export const assignResultSchema = z
  .object({
    assigned: z.array(
      z.object({ registrationId: z.uuid(), studentId: z.uuid(), reference: z.string() }),
    ),
    slot: slotSchema,
    notifications: notificationCountsSchema,
  })
  .meta({ id: 'AssignStudentsResult' });
export type AssignResultDto = z.infer<typeof assignResultSchema>;

export const moveResultSchema = z
  .object({
    registration: assignmentItemSchema,
    slot: slotSchema,
    notifications: notificationCountsSchema,
  })
  .meta({ id: 'MoveAssignmentResult' });
export type MoveResultDto = z.infer<typeof moveResultSchema>;

export const historyItemSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(SCHEDULE_CHANGE_KINDS),
    changedAt: instant,
    reason: z.string().nullable(),
    affectedStudents: z.number().int(),
    before: z.record(z.string(), z.unknown()),
    after: z.record(z.string(), z.unknown()),
  })
  .meta({ id: 'ExamEventHistoryItem' });
export type HistoryItemDto = z.infer<typeof historyItemSchema>;

export const eventOptionsSchema = z
  .object({
    categories: z.array(z.object({ id: z.uuid(), name: z.string() })),
    levels: z.array(z.object({ id: z.uuid(), name: z.string(), sequence: z.number().int() })),
    allocationModes: z.array(allocationMode),
    phases: z.array(z.enum(PHASES)),
    timeZone: z.string(),
    limits: z.object({
      maxSlotCapacity: z.number().int(),
      maxAssignBatch: z.number().int(),
      maxReasonLength: z.number().int(),
    }),
  })
  .meta({ id: 'ExamEventOptions' });
export type EventOptionsDto = z.infer<typeof eventOptionsSchema>;

export const selectionResultSchema = z
  .object({
    registrationId: z.uuid(),
    reference: z.string(),
    status: registrationStatus,
    confirmedAt: instant.nullable(),
    event: studentEventSchema,
    slot: studentSlotSchema,
  })
  .meta({ id: 'ExamSlotSelectionResult' });
export type SelectionResultDto = z.infer<typeof selectionResultSchema>;
