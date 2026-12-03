import { ApiError } from './api-error';

/*
 * Small narrowing helpers for response parsers. A required value that is missing or malformed
 * throws, and `parseEnvelope` turns that into an ApiError, so a page shows its error state rather
 * than guessing (never a silent default for counts, statuses or ids).
 */

export type UnknownRecord = Record<string, unknown>;

export class ShapeError extends Error {}

export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function record(value: unknown): UnknownRecord {
  if (!isRecord(value)) throw new ShapeError();
  return value;
}

export function text(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') throw new ShapeError();
  return value;
}

export function nullableText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new ShapeError();
  return value;
}

export function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new ShapeError();
  return value;
}

export function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new ShapeError();
  return value;
}

export function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new ShapeError();
  return value;
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) throw new ShapeError();
  return value as T;
}

/** Unwraps `{ data }` and runs `read`; any shape problem becomes an ApiError. */
export function parseEnvelope<T>(payload: unknown, what: string, read: (data: unknown) => T): T {
  try {
    return read(record(payload).data);
  } catch (error) {
    if (error instanceof ShapeError) {
      throw new ApiError('unknown', { cause: `Unexpected ${what} response shape` });
    }
    throw error;
  }
}

export function pageMeta(value: unknown) {
  const raw = record(value);
  return {
    page: count(raw.page),
    pageSize: count(raw.pageSize),
    totalItems: count(raw.totalItems),
    totalPages: count(raw.totalPages),
  };
}
