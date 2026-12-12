/**
 * Date and time form values in a named IANA time zone (the organization's), converted to and
 * from ISO instants with an offset. Native `datetime-local` inputs have no zone, so the zone is
 * applied here and never taken from the browser.
 */

const INPUT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function partsOf(instant: Date, timeZone: string): Parts {
  const found = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    Number(found.find((part) => part.type === type)?.value ?? '0');
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: pick('hour'),
    minute: pick('minute'),
  };
}

/** Offset of the zone from UTC at an instant, in minutes (Asia/Kolkata: 330). */
function offsetMinutes(instantMs: number, timeZone: string): number {
  const parts = partsOf(new Date(instantMs), timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  return Math.round((asUtc - Math.floor(instantMs / 60_000) * 60_000) / 60_000);
}

const pad = (value: number) => String(value).padStart(2, '0');

/** An instant as a `YYYY-MM-DDTHH:mm` form value in the zone; empty for an invalid instant. */
export function isoToZonedInput(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const p = partsOf(date, timeZone);
  return `${String(p.year).padStart(4, '0')}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/**
 * A `YYYY-MM-DDTHH:mm` value read in the zone, as an ISO 8601 string with that zone's offset
 * ("2027-01-15T09:00:00+05:30"). Null when the value is empty or not a real date and time.
 */
export function zonedInputToIso(value: string, timeZone: string): string | null {
  const match = INPUT_PATTERN.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(wall);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59
  ) {
    return null;
  }
  // The wall time is read as UTC first, then corrected by the zone's offset at that moment.
  let offset = offsetMinutes(wall, timeZone);
  offset = offsetMinutes(wall - offset * 60_000, timeZone);
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  return `${value}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** The instant of a calendar day's first minute (`start`) or last minute (`end`) in the zone. */
export function zonedDayBoundary(
  day: string,
  edge: 'start' | 'end',
  timeZone: string,
): string | null {
  return zonedInputToIso(`${day}T${edge === 'start' ? '00:00' : '23:59'}`, timeZone);
}

/** The calendar day (`YYYY-MM-DD`) of an instant in the zone. */
export function zonedDay(iso: string, timeZone: string): string {
  return isoToZonedInput(iso, timeZone).slice(0, 10);
}

/** Now as a form value in the zone. */
export function zonedNow(timeZone: string, now: Date = new Date()): string {
  return isoToZonedInput(now.toISOString(), timeZone);
}
