import { z, type ZodType } from 'zod';

import { AppError, type ErrorDetail } from '../errors/app-error.js';

/**
 * Shared validation building blocks. Every route declares zod schemas for params, query,
 * headers and body, and Fastify rejects anything that doesn't match before the handler runs.
 * Prefer allowlists (enums, regexes, max lengths) over blocklists.
 */

/** Resource identifiers are UUIDs (v7 preferred for new rows, see docs/database-conventions.md). */
export const idSchema = z.uuid();

export const idParamsSchema = z.object({ id: idSchema });

/** Trimmed, non-empty text with an explicit upper bound. Every free-text field needs a max. */
export function text(max: number, min = 1) {
  return z.string().trim().min(min).max(max);
}

export const emailSchema = z.email().max(254).toLowerCase();

/** ISO-8601 timestamp with offset, e.g. 2026-11-28T09:30:00Z. */
export const isoDateTimeSchema = z.iso.datetime({ offset: true });

export function zodIssuesToDetails(error: z.ZodError, prefix?: string): ErrorDetail[] {
  return error.issues.map((issue) => {
    const path = issue.path.map(String).join('.');
    const field = [prefix, path].filter((part) => part !== undefined && part !== '').join('.');
    return field === '' ? { issue: issue.message } : { field, issue: issue.message };
  });
}

/** Validates data that did not come through a route schema (e.g. a webhook payload). */
export function parseOrThrow<T>(schema: ZodType<T>, value: unknown, prefix?: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw AppError.validation(zodIssuesToDetails(result.error, prefix));
  return result.data;
}
