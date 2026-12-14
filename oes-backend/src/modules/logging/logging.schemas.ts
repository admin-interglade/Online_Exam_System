import { z } from 'zod';

import { RUNTIME_LOG_LEVELS } from '../../observability/log-level.js';

export const logLevelBodySchema = z
  .object({
    level: z.enum(RUNTIME_LOG_LEVELS),
    /** 1 to 60 minutes; the level reverts to the configured one afterwards. */
    expiresInMinutes: z.number().int().min(1).max(60).optional(),
  })
  .strict();

export const logLevelStateSchema = z.object({
  level: z.string(),
  defaultLevel: z.string(),
  expiresAt: z.iso.datetime({ offset: true }).nullable(),
});

const clientLogLevel = z.enum(['debug', 'info', 'warn', 'error']);

const detailValue = z.union([z.string().max(500), z.number(), z.boolean(), z.null()]);

/** What the browser logger sends (docs/structured-logging-api.md, decision 10). */
export const clientLogEntrySchema = z
  .object({
    timestamp: z.iso.datetime({ offset: true }).optional(),
    level: clientLogLevel,
    message: z.string().min(1).max(500),
    correlationId: z.string().min(8).max(64).optional(),
    operation: z.string().max(100).optional(),
    errorCode: z.string().max(100).optional(),
    attemptId: z.string().max(64).optional(),
    route: z.string().max(300).optional(),
    details: z.record(z.string().max(60), detailValue).optional(),
  })
  .strict();

export const clientLogsBodySchema = z
  .object({ entries: z.array(clientLogEntrySchema).min(1).max(20) })
  .strict()
  .refine((body) => JSON.stringify(body).length <= 16 * 1024, {
    error: 'The batch is larger than 16 KB.',
  });

export const clientLogsResponseSchema = z.object({ accepted: z.number().int().min(0) });
