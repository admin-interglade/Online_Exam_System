import { z } from 'zod';

import { CACHE_CATEGORIES } from '../../common/cache/index.js';

export const examCacheParamsSchema = z.object({ examId: z.uuid() });

export const cacheReadinessSchema = z
  .object({
    examId: z.uuid(),
    paperVersion: z.number().int(),
    cacheEnabled: z.boolean(),
    status: z.enum(['NOT_SCHEDULED', 'PENDING', 'RUNNING', 'READY', 'INCOMPLETE', 'FAILED']),
    expectedPapers: z.number().int(),
    generatedPapers: z.number().int(),
    cachedPapers: z.number().int(),
    failedPapers: z.number().int(),
    payloadBytes: z.number().int(),
    redisUsedMemoryBytes: z.number().int().nullable(),
    failureReason: z.string().nullable(),
    failures: z.array(z.object({ reason: z.string(), count: z.number().int() })),
    attemptCount: z.number().int(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    durationMs: z.number().int().nullable(),
    nextAttemptAt: z.string().nullable(),
    stale: z.boolean(),
  })
  .meta({ id: 'ExamCacheReadiness' });

const categoryStatsSchema = z.object({
  hits: z.number().int(),
  misses: z.number().int(),
  bypassed: z.number().int(),
  errors: z.number().int(),
  writes: z.number().int(),
  writeFailures: z.number().int(),
  invalidations: z.number().int(),
  invalidationFailures: z.number().int(),
  hitRatioPercent: z.number().nullable(),
});

export const cacheStatsSchema = z
  .object({
    enabled: z.boolean(),
    breaker: z.enum(['CLOSED', 'OPEN', 'HALF_OPEN']),
    categories: z.record(z.enum(CACHE_CATEGORIES), categoryStatsSchema),
    health: z.object({
      status: z.enum(['healthy', 'unhealthy', 'disabled']),
      latencyMs: z.number().nullable(),
    }),
  })
  .meta({ id: 'CacheStats' });
