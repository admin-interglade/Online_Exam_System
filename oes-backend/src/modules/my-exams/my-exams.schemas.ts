import { z } from 'zod';

import {
  ELIGIBILITY_STATUSES,
  MY_EXAMS_TABS,
  QUALIFICATION_STATUSES,
  REGISTRATION_STATUSES,
  RESULT_STATUSES,
  START_ACTIONS,
  UPCOMING_STATUSES,
} from './my-exams.rules.js';

/** Each upcoming card re-runs the start checks, so a page stays small. */
export const MY_EXAMS_PAGE = { defaultLimit: 10, maxLimit: 20 } as const;

export const myExamsQuerySchema = z
  .object({
    /** Omitted: the first page of both lists (one call renders the page). */
    tab: z.enum(MY_EXAMS_TABS).optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(MY_EXAMS_PAGE.maxLimit)
      .default(MY_EXAMS_PAGE.defaultLimit),
    /** A level key such as `LEVEL_1` (case and separators are normalized). */
    level: z
      .string()
      .trim()
      .max(40)
      .transform((value) => value.toUpperCase().replace(/[\s-]+/g, '_'))
      .pipe(z.string().regex(/^[A-Z0-9_]+$/, { error: 'level is not a level key' }))
      .optional(),
    /** An exam cycle label such as `2026-27` (the academic year April–March). */
    examCycle: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}$/, { error: 'examCycle must look like 2026-27' })
      .optional(),
    /** Search by exam name. */
    q: z.string().trim().min(1).max(100).optional(),
  })
  .meta({ id: 'MyExamsQuery' });
export type MyExamsQuery = z.infer<typeof myExamsQuerySchema>;

const paginationSchema = z.object({
  page: z.number().int(),
  limit: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});

export const upcomingExamSchema = z
  .object({
    examId: z.uuid(),
    examName: z.string(),
    level: z.string(),
    levelName: z.string(),
    /** The student's date, start and end in the organization's zone (their slot when they have one). */
    examDate: z.string(),
    startTime: z.string(),
    endTime: z.string(),
    timezone: z.string(),
    /** The same window as UTC instants: the countdown counts to these. */
    startAt: z.string(),
    endAt: z.string(),
    durationMinutes: z.number().int(),
    slotLabel: z.string().nullable(),
    status: z.enum(UPCOMING_STATUSES),
    registrationStatus: z.enum(REGISTRATION_STATUSES),
    eligibilityStatus: z.enum(ELIGIBILITY_STATUSES),
    /** Whether Start/Continue is offered now. `POST /start` re-checks everything regardless. */
    canStart: z.boolean(),
    action: z.enum(START_ACTIONS).nullable(),
    /** The running attempt (Continue). */
    attemptId: z.uuid().nullable(),
    /** Why Start is not offered (the failing check's message); null when it is. */
    message: z.string().nullable(),
  })
  .meta({ id: 'MyUpcomingExam' });
export type UpcomingExamDto = z.infer<typeof upcomingExamSchema>;

export const pastExamSchema = z
  .object({
    examId: z.uuid(),
    /** Null when the student never sat the exam (NOT_ATTEMPTED). */
    attemptId: z.uuid().nullable(),
    attemptNumber: z.number().int().nullable(),
    examName: z.string(),
    level: z.string(),
    levelName: z.string(),
    examDate: z.string().nullable(),
    submittedAt: z.string().nullable(),
    /** Marks, maximum, percentage and qualification: only for a PUBLISHED result, else null. */
    score: z.number().nullable(),
    totalMarks: z.number().nullable(),
    percentage: z.number().nullable(),
    resultStatus: z.enum(RESULT_STATUSES),
    qualificationStatus: z.enum(QUALIFICATION_STATUSES).nullable(),
    /** View Result is offered. */
    hasResult: z.boolean(),
    /** Download Scorecard is offered (published, and the organization allows downloads). */
    hasScorecard: z.boolean(),
  })
  .meta({ id: 'MyPastExam' });
export type PastExamDto = z.infer<typeof pastExamSchema>;

export const myExamsSchema = z
  .object({
    /** The server clock: the browser aligns its countdown to it. */
    serverTime: z.string(),
    timezone: z.string(),
    upcoming: z
      .object({ items: z.array(upcomingExamSchema), pagination: paginationSchema })
      .optional(),
    past: z.object({ items: z.array(pastExamSchema), pagination: paginationSchema }).optional(),
    filters: z.object({
      levels: z.array(z.object({ level: z.string(), levelName: z.string() })),
      /** Newest first; empty when the student has no scheduled exam. */
      examCycles: z.array(z.string()),
    }),
  })
  .meta({ id: 'MyExams' });
export type MyExamsDto = z.infer<typeof myExamsSchema>;

export const calendarParamsSchema = z.object({ examId: z.uuid() });
