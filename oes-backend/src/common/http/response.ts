import { z, type ZodType } from 'zod';

import { ERROR_CODES } from '../errors/app-error.js';

import { pageMetaSchema } from './pagination.js';

/**
 * Response envelopes. Every API endpoint returns one of these shapes:
 *
 *   success:    { "data": <resource or array>, "meta"?: { ... } }
 *   paginated:  { "data": [ ... ], "meta": { "pagination": { ... } } }
 *   error:      { "error": { "code", "message", "correlationId", "details"? } }
 *
 * Operational endpoints (/health/*) are the only exception and return a plain status object.
 */

export const errorDetailSchema = z.object({
  field: z.string().optional(),
  issue: z.string(),
});

export const errorResponseSchema = z
  .object({
    error: z.object({
      code: z.enum(Object.values(ERROR_CODES)),
      message: z.string(),
      correlationId: z.string(),
      details: z.array(errorDetailSchema).optional(),
    }),
  })
  .meta({ id: 'ErrorResponse' });

export type ErrorResponseBody = z.infer<typeof errorResponseSchema>;

export function dataResponseSchema<T extends ZodType>(schema: T) {
  return z.object({ data: schema });
}

export function paginatedResponseSchema<T extends ZodType>(itemSchema: T) {
  return z.object({
    data: z.array(itemSchema),
    meta: z.object({ pagination: pageMetaSchema }),
  });
}

export function ok<T>(data: T): { data: T } {
  return { data };
}

export function paginated<T>(
  data: T[],
  pagination: z.infer<typeof pageMetaSchema>,
): { data: T[]; meta: { pagination: z.infer<typeof pageMetaSchema> } } {
  return { data, meta: { pagination } };
}

/** Standard error responses to spread into a route's `schema.response`. */
export const standardErrorResponses = {
  400: errorResponseSchema,
  401: errorResponseSchema,
  403: errorResponseSchema,
  404: errorResponseSchema,
  429: errorResponseSchema,
  500: errorResponseSchema,
} as const;
