/**
 * Display helpers for ISO 8601 instants that belong to a published IANA time zone (e.g. exam
 * schedules). Values are always shown in the schedule's own zone, so every visitor sees the
 * same official date and time, followed by the zone name.
 */

function format(
  iso: string,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
  locale?: string,
): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(new Date(iso));
}

/** "27 Nov 2026" in the given zone. */
export function formatZonedDate(iso: string, timeZone: string, locale?: string): string {
  return format(iso, timeZone, { dateStyle: 'medium' }, locale);
}

/** "27 Nov 2026, 11:59 pm" in the given zone. */
export function formatZonedDateTime(iso: string, timeZone: string, locale?: string): string {
  return format(iso, timeZone, { dateStyle: 'medium', timeStyle: 'short' }, locale);
}

/** "27–28 Nov 2026" (or a single date when both fall on the same day) in the given zone. */
export function formatZonedDateRange(
  startIso: string,
  endIso: string,
  timeZone: string,
  locale?: string,
): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone }).formatRange(
    new Date(startIso),
    new Date(endIso),
  );
}

/** Short and long zone names at that instant, e.g. { short: "GMT+5:30", long: "India Standard Time" }. */
export function getTimeZoneNames(
  iso: string,
  timeZone: string,
  locale?: string,
): { short: string; long: string } {
  const read = (timeZoneName: 'short' | 'long') =>
    new Intl.DateTimeFormat(locale, { timeZone, timeZoneName })
      .formatToParts(new Date(iso))
      .find((part) => part.type === 'timeZoneName')?.value ?? timeZone;
  return { short: read('short'), long: read('long') };
}

/** Calendar parts for a date tile: { month: "NOV", day: "27", year: "2026" }. */
export function getZonedDateParts(
  iso: string,
  timeZone: string,
  locale?: string,
): { month: string; day: string; year: string } {
  const parts = new Intl.DateTimeFormat(locale, {
    timeZone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).formatToParts(new Date(iso));
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return { month: pick('month'), day: pick('day'), year: pick('year') };
}

/** Sortable "YYYY-MM" key and "November 2026" label for grouping by month in a zone. */
export function getZonedMonth(
  iso: string,
  timeZone: string,
  locale?: string,
): { key: string; label: string } {
  const date = new Date(iso);
  const numeric = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' })
    .formatToParts(date)
    .reduce<Record<string, string>>((acc, part) => ({ ...acc, [part.type]: part.value }), {});
  return {
    key: `${numeric.year ?? ''}-${numeric.month ?? ''}`,
    label: format(iso, timeZone, { month: 'long', year: 'numeric' }, locale),
  };
}
