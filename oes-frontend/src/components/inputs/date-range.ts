/** A calendar range of ISO days (`YYYY-MM-DD`), both ends included. */
export interface DateRange {
  from: string;
  to: string;
}

const DAY_MS = 86_400_000;

/** Days from `from` to `to`, counting both ends. */
export function countDays(range: DateRange): number {
  const start = Date.parse(`${range.from}T00:00:00Z`);
  const end = Date.parse(`${range.to}T00:00:00Z`);
  return Math.round((end - start) / DAY_MS) + 1;
}

export type DateRangeValidation = { ok: true; range: DateRange } | { ok: false; message: string };

/** Both dates required; the end may not precede the start; the span must fit `maxDays`. */
export function validateDateRange(
  draft: { from: string | null; to: string | null },
  maxDays?: number,
): DateRangeValidation {
  if (!draft.from || !draft.to) return { ok: false, message: 'Choose a start and an end date.' };
  const range = { from: draft.from, to: draft.to };
  if (range.to < range.from) {
    return { ok: false, message: 'The end date cannot be earlier than the start date.' };
  }
  if (maxDays !== undefined && countDays(range) > maxDays) {
    return { ok: false, message: `Choose a range of at most ${maxDays} days.` };
  }
  return { ok: true, range };
}
