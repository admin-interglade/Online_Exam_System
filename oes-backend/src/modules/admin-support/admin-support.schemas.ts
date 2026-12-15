import { z } from 'zod';

import {
  STUDENT_ATTEMPTS_LIMIT,
  TIMELINE_EVENT_TYPES,
  TIMELINE_LIMIT,
  TIMELINE_SOURCES,
  TIMELINE_STATUSES,
} from './admin-support.rules.js';

/** Schemas of `/api/v1/admin/support` (docs/admin-support-api.md). */

export const studentParamsSchema = z.object({ studentId: z.uuid() });
export const attemptParamsSchema = z.object({ attemptId: z.uuid() });

/** `eventType=A,B` (or a repeated parameter): every value must be a known event type. */
const eventTypeList = z
  .preprocess(
    (value) => {
      if (value === undefined || value === '') return undefined;
      const parts = Array.isArray(value) ? value : [value];
      return parts.flatMap((part) => String(part).split(',')).map((part) => part.trim());
    },
    z.array(z.enum(TIMELINE_EVENT_TYPES)).min(1).max(TIMELINE_EVENT_TYPES.length),
  )
  .optional();

const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

export const timelineQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(TIMELINE_LIMIT.max).default(TIMELINE_LIMIT.default),
    from: instant.optional(),
    to: instant.optional(),
    eventType: eventTypeList,
  })
  .superRefine((query, context) => {
    if (query.from && query.to && query.from.getTime() > query.to.getTime()) {
      context.addIssue({
        code: 'custom',
        path: ['from'],
        message: '"from" must not be after "to".',
      });
    }
  });
export type TimelineQuery = z.infer<typeof timelineQuerySchema>;

const examLevelSchema = z.string().regex(/^[A-Z0-9_]+$/);

export const attemptSummarySchema = z.object({
  attemptId: z.uuid(),
  studentId: z.uuid(),
  examId: z.uuid(),
  examName: z.string(),
  examLevel: examLevelSchema,
  attemptNumber: z.number().int(),
  status: z.string(),
  startedAt: z.string(),
  submittedAt: z.string().nullable(),
});
export type AttemptSummaryDto = z.infer<typeof attemptSummarySchema>;

export const studentAttemptsSchema = z.object({
  student: z.object({
    studentId: z.uuid(),
    displayName: z.string(),
    schoolName: z.string().nullable(),
    categoryName: z.string().nullable(),
  }),
  attempts: z.array(
    z.object({
      attemptId: z.uuid(),
      examId: z.uuid(),
      examName: z.string(),
      examLevel: examLevelSchema,
      attemptNumber: z.number().int(),
      status: z.string(),
      startedAt: z.string(),
      submittedAt: z.string().nullable(),
    }),
  ),
  truncated: z.boolean(),
});
export type StudentAttemptsDto = z.infer<typeof studentAttemptsSchema>;

const scalar = z.union([z.string(), z.number(), z.boolean()]);

export const timelineEventSchema = z.object({
  id: z.string(),
  occurredAt: z.string(),
  // Open strings in the response contract: a newer backend may add values and clients must cope.
  type: z.enum(TIMELINE_EVENT_TYPES),
  status: z.enum(TIMELINE_STATUSES),
  title: z.string(),
  description: z.string().nullable(),
  correlationId: z.string().nullable(),
  requestId: z.string().nullable(),
  service: z.string().nullable(),
  source: z.enum(TIMELINE_SOURCES),
  metadata: z.record(z.string(), scalar),
});
export type TimelineEventDto = z.infer<typeof timelineEventSchema>;

export const timelineSchema = z.object({
  attempt: attemptSummarySchema,
  items: z.array(timelineEventSchema),
  pagination: z.object({
    page: z.number().int(),
    limit: z.number().int(),
    pageSize: z.number().int(),
    totalItems: z.number().int(),
    totalPages: z.number().int(),
  }),
  links: z
    .object({
      dashboardUrl: z.string().optional(),
      logsUrl: z.string().optional(),
      traceUrl: z.string().optional(),
      errorUrl: z.string().optional(),
    })
    .optional(),
});
export type TimelineDto = z.infer<typeof timelineSchema>;

export { STUDENT_ATTEMPTS_LIMIT };
