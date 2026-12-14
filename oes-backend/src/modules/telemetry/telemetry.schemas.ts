import { z } from 'zod';

import { M } from '../../observability/metric-names.js';

/** The browser metrics the server accepts, with the label each may carry (a strict allow-list). */
export const CLIENT_METRIC_NAMES = [
  M.frontendPageLoad,
  M.frontendWebVital,
  M.frontendRouteChange,
  M.frontendApiDuration,
  M.frontendApiError,
  M.frontendJsError,
  M.frontendExamDuration,
] as const;

/** Upper bounds (ms) of the browser histogram buckets; one more bucket holds everything above. */
export const CLIENT_BUCKET_BOUNDS_MS = [50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000] as const;

const labelText = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9_./:\-*]+$/, 'must be a route template or an enum value');

/** Labels the browser may send. Anything else is a 400, so a bug cannot create new series. */
export const clientMetricLabelsSchema = z
  .object({
    operation: labelText,
    route: labelText,
    method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']),
    status: z.string().regex(/^([1-5]\d\d|[1-5]xx)$/),
    level: z.enum(['LEVEL_1', 'LEVEL_2', 'LEVEL_3']),
  })
  .partial()
  .strict();

export const clientMetricSchema = z
  .object({
    name: z.enum(CLIENT_METRIC_NAMES),
    labels: clientMetricLabelsSchema.optional(),
    /** Samples (counter: the increase). */
    count: z.number().int().min(0).max(10_000),
    /** Sum of the durations in ms (histograms). */
    sum: z.number().min(0).max(1e9).optional(),
    /** Samples per bucket: the bounds above plus one overflow bucket. */
    buckets: z
      .array(z.number().int().min(0).max(10_000))
      .length(CLIENT_BUCKET_BOUNDS_MS.length + 1)
      .optional(),
  })
  .strict();

export const clientTelemetryBodySchema = z
  .object({ metrics: z.array(clientMetricSchema).min(1).max(50) })
  .strict()
  .refine((body) => JSON.stringify(body).length <= 16 * 1024, {
    error: 'The batch is larger than 16 KB.',
  });

export const clientTelemetryResponseSchema = z.object({ accepted: z.number().int().min(0) });

export type ClientMetric = z.infer<typeof clientMetricSchema>;
