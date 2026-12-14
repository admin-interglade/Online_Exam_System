import { z } from 'zod';

import { paginationQuerySchema } from '../../common/http/pagination.js';
import { QUEUE_NAMES, QUEUE_PRIORITIES } from '../../queue/queue.constants.js';

/** Request and response schemas of `/api/v1/admin/queues` (docs/message-queue.md). */

export const DEAD_LETTER_STATUSES = ['OPEN', 'REPLAYED', 'RESOLVED'] as const;
const QUEUE_ALERTS = ['BACKLOG', 'MESSAGE_AGE', 'DEAD_LETTERS', 'BROKER_UNAVAILABLE'] as const;

export const queueOverviewSchema = z.object({
  provider: z.enum(['postgres', 'sqs']),
  brokerHealthy: z.boolean(),
  queues: z.array(
    z.object({
      name: z.enum(QUEUE_NAMES),
      deadLetterQueue: z.string(),
      priority: z.enum(QUEUE_PRIORITIES),
      description: z.string(),
      concurrency: z.number().int(),
      ackTimeoutSeconds: z.number(),
      maxAttempts: z.number().int(),
      depth: z
        .object({
          ready: z.number().int(),
          inFlight: z.number().int(),
          delayed: z.number().int(),
          oldestAgeSeconds: z.number().nullable(),
        })
        .nullable(),
      deadLetters: z.object({
        open: z.number().int(),
        oldestOpenAgeSeconds: z.number().nullable(),
      }),
      alerts: z.array(z.enum(QUEUE_ALERTS)),
    }),
  ),
  outbox: z.object({
    pending: z.number().int(),
    due: z.number().int(),
    oldestDueAgeSeconds: z.number().nullable(),
    alert: z.boolean(),
  }),
});

export const deadLetterListQuerySchema = paginationQuerySchema.extend({
  queue: z.enum(QUEUE_NAMES).optional(),
  status: z.enum(DEAD_LETTER_STATUSES).default('OPEN'),
});

export const deadLetterParamsSchema = z.object({ deadLetterId: z.uuid() });

export const deadLetterSummarySchema = z.object({
  id: z.uuid(),
  queue: z.string(),
  deadLetterQueue: z.string(),
  messageId: z.uuid(),
  messageType: z.string(),
  messageVersion: z.number().int().nullable(),
  correlationId: z.string().nullable(),
  reason: z.enum(['PERMANENT', 'RETRIES_EXHAUSTED']),
  errorCode: z.string(),
  errorMessage: z.string(),
  deliveryCount: z.number().int(),
  deadLetteredAt: z.iso.datetime(),
  status: z.enum(DEAD_LETTER_STATUSES),
  handledAt: z.iso.datetime().nullable(),
  replayMessageId: z.uuid().nullable(),
});

export const deadLetterDetailSchema = deadLetterSummarySchema.extend({
  idempotencyKey: z.string().nullable(),
  firstReceivedAt: z.iso.datetime().nullable(),
  enqueuedAt: z.iso.datetime().nullable(),
  handledBy: z.uuid().nullable(),
  handledReason: z.string().nullable(),
  /** The message as received: identifiers only, never secrets (checked when published). */
  envelope: z.unknown(),
  allowedActions: z.array(z.enum(['REPLAY', 'RESOLVE'])),
});

export const handleDeadLetterBodySchema = z.strictObject({
  reason: z.string().trim().min(5).max(500),
});

export type DeadLetterSummary = z.infer<typeof deadLetterSummarySchema>;
export type DeadLetterDetail = z.infer<typeof deadLetterDetailSchema>;
export type QueueOverview = z.infer<typeof queueOverviewSchema>;
