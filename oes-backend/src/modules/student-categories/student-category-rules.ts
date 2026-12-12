/** Pure rules for configuring student categories (no database, no HTTP). */

/** Grades the platform supports (the same 1-12 range the database and registration use). */
export const CATEGORY_GRADES = Array.from({ length: 12 }, (_, index) => index + 1);
export const CATEGORY_MAX_AGE = 100;
export const CATEGORY_MAX_PRIORITY = 1000;
export const CATEGORY_DEFAULT_PRIORITY = 100;

export const CATEGORY_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type CategoryStatus = (typeof CATEGORY_STATUSES)[number];

export interface CategoryRanges {
  readonly minAge: number;
  readonly maxAge: number;
  readonly minGrade: number;
  readonly maxGrade: number;
}

/**
 * Categories store an inclusive grade RANGE (registration and the public eligibility check match
 * on it), so a combination of grades must be consecutive. Returns the range, or an issue text
 * for the `grades` field. Duplicates are rejected, not silently merged.
 */
export function gradesToRange(
  grades: readonly number[],
): { ok: true; minGrade: number; maxGrade: number } | { ok: false; issue: string } {
  if (grades.length === 0) return { ok: false, issue: 'Choose at least one grade.' };
  if (new Set(grades).size !== grades.length) {
    return { ok: false, issue: 'A grade is selected more than once.' };
  }
  const sorted = [...grades].sort((a, b) => a - b);
  const [first] = sorted;
  const last = sorted[sorted.length - 1];
  if (first === undefined || last === undefined) return { ok: false, issue: 'Invalid grades.' };
  if (last - first + 1 !== sorted.length) {
    return {
      ok: false,
      issue: 'Grades must be consecutive (for example 5, 6 and 7); a category covers one range.',
    };
  }
  return { ok: true, minGrade: first, maxGrade: last };
}

/** Every grade from `minGrade` to `maxGrade`, for display. */
export function expandGrades(minGrade: number, maxGrade: number): number[] {
  return Array.from({ length: maxGrade - minGrade + 1 }, (_, index) => minGrade + index);
}

const intersects = (aLow: number, aHigh: number, bLow: number, bHigh: number) =>
  aLow <= bHigh && bLow <= aHigh;

/**
 * Two categories overlap when a student could belong to both: their age ranges AND their grade
 * ranges both intersect (inclusive).
 */
export function categoriesOverlap(a: CategoryRanges, b: CategoryRanges): boolean {
  return (
    intersects(a.minAge, a.maxAge, b.minAge, b.maxAge) &&
    intersects(a.minGrade, a.maxGrade, b.minGrade, b.maxGrade)
  );
}

/** Upper-case code from a name: "Junior (Grades 5-7)" becomes "JUNIOR-GRADES-5-7". */
export function codeFromName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug === '' ? 'CATEGORY' : slug;
}

export const CATEGORY_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,49}$/;

/** True for a real calendar day written as "YYYY-MM-DD" (so not 2026-02-30). */
export function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}
