import { createHash } from 'node:crypto';

/**
 * Pure rules of the student's "My Exams" page (docs/my-exams-api.md). Nothing here reads the
 * database or the clock: the service passes every fact in, so each rule is unit-tested alone.
 */

export const MY_EXAMS_TABS = ['upcoming', 'past'] as const;
export type MyExamsTab = (typeof MY_EXAMS_TABS)[number];

/**
 * The state of an upcoming exam card, decided from the same checks `POST /start` runs:
 * - UPCOMING: everything is in order, the window has not opened yet.
 * - LIVE: the window is open and every check passes: Start is offered.
 * - IN_PROGRESS: a running attempt exists: Continue is offered (when the checks still pass).
 * - REGISTRATION_INCOMPLETE: a registration, registration fee or exam fee is missing.
 * - NOT_ELIGIBLE: category, level progression, attempts or mode refuse the student.
 * - EXPIRED: the window (or the student's slot) has closed.
 */
export const UPCOMING_STATUSES = [
  'UPCOMING',
  'LIVE',
  'IN_PROGRESS',
  'REGISTRATION_INCOMPLETE',
  'NOT_ELIGIBLE',
  'EXPIRED',
] as const;
export type UpcomingStatus = (typeof UPCOMING_STATUSES)[number];

export const REGISTRATION_STATUSES = ['REGISTERED', 'PENDING_PAYMENT', 'NOT_REGISTERED'] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];

export const ELIGIBILITY_STATUSES = ['ELIGIBLE', 'PENDING', 'NOT_ELIGIBLE'] as const;
export type EligibilityStatus = (typeof ELIGIBILITY_STATUSES)[number];

export const START_ACTIONS = ['START', 'CONTINUE'] as const;
export type StartAction = (typeof START_ACTIONS)[number];

/**
 * PUBLISHED: the result is published and shown. PENDING: submitted, not published yet (a
 * withheld result reads the same, like `GET …/result`). NOT_AVAILABLE: the attempt ended without
 * a result (abandoned, disqualified). NOT_ATTEMPTED: registered, but the window closed unused.
 */
export const RESULT_STATUSES = ['PUBLISHED', 'PENDING', 'NOT_AVAILABLE', 'NOT_ATTEMPTED'] as const;
export type ResultStatus = (typeof RESULT_STATUSES)[number];

export const QUALIFICATION_STATUSES = ['QUALIFIED', 'NOT_QUALIFIED', 'PENDING'] as const;
export type QualificationStatus = (typeof QUALIFICATION_STATUSES)[number];

// --- upcoming ----------------------------------------------------------------------------------

interface Check {
  readonly passed: boolean;
  readonly code: string | null;
  readonly message: string;
}

/** What the exam-attempts eligibility answers (only the fields the card needs). */
export interface EligibilityFacts {
  readonly checks: Readonly<Record<string, Check>>;
  readonly attempt: { readonly existing: { readonly attemptId: string } | null };
}

export interface UpcomingState {
  readonly status: UpcomingStatus;
  readonly eligibilityStatus: EligibilityStatus;
  /** True only when `POST /start` would accept the student now (the consent is taken there). */
  readonly canStart: boolean;
  readonly action: StartAction | null;
  readonly attemptId: string | null;
  /** Why Start is not offered, in the words of the failing check; null when it is. */
  readonly message: string | null;
}

const REGISTRATION_CHECKS = ['registrationFee', 'registration', 'examFee'] as const;
const ELIGIBILITY_CHECKS = ['category', 'levelProgression', 'previousAttempt'] as const;

const failing = (facts: EligibilityFacts, keys: readonly string[]): Check | undefined =>
  keys.map((key) => facts.checks[key]).find((check) => check !== undefined && !check.passed);

/**
 * The card state from the eligibility checks. The consent check is ignored: the declaration is
 * accepted on the exam start page, which then calls `POST /start` (which re-checks everything).
 */
export function upcomingState(facts: EligibilityFacts): UpcomingState {
  const running = facts.attempt.existing;
  const registration = failing(facts, REGISTRATION_CHECKS);
  const eligibility = failing(facts, ELIGIBILITY_CHECKS);
  const schedule = facts.checks.schedule;
  const levelPending = facts.checks.levelProgression?.code === 'LEVEL_RESULT_PENDING';
  const eligibilityStatus: EligibilityStatus = levelPending
    ? 'PENDING'
    : eligibility
      ? 'NOT_ELIGIBLE'
      : 'ELIGIBLE';
  const allPass = !registration && !eligibility && schedule?.passed === true;
  const blocked = (status: UpcomingStatus, message: string | null): UpcomingState => ({
    status,
    eligibilityStatus,
    canStart: false,
    action: null,
    attemptId: running?.attemptId ?? null,
    message,
  });

  if (running) {
    return allPass
      ? {
          status: 'IN_PROGRESS',
          eligibilityStatus,
          canStart: true,
          action: 'CONTINUE',
          attemptId: running.attemptId,
          message: null,
        }
      : blocked('IN_PROGRESS', (registration ?? eligibility ?? schedule)?.message ?? null);
  }
  if (registration) return blocked('REGISTRATION_INCOMPLETE', registration.message);
  if (eligibility) return blocked('NOT_ELIGIBLE', eligibility.message);
  if (!schedule || schedule.passed) {
    return {
      status: 'LIVE',
      eligibilityStatus,
      canStart: true,
      action: 'START',
      attemptId: null,
      message: null,
    };
  }
  if (schedule.code === 'AFTER_WINDOW') return blocked('EXPIRED', schedule.message);
  return blocked('UPCOMING', schedule.message);
}

export function registrationStatusOf(stored: string | null): RegistrationStatus {
  if (stored === 'CONFIRMED') return 'REGISTERED';
  if (stored === 'PENDING_PAYMENT') return 'PENDING_PAYMENT';
  return 'NOT_REGISTERED';
}

// --- past --------------------------------------------------------------------------------------

const FINISHED = new Set(['SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED']);

export function resultStatusOf(input: {
  attemptStatus: string | null;
  published: boolean;
}): ResultStatus {
  if (input.attemptStatus === null) return 'NOT_ATTEMPTED';
  if (input.published) return 'PUBLISHED';
  return FINISHED.has(input.attemptStatus) ? 'PENDING' : 'NOT_AVAILABLE';
}

export function qualificationOf(stored: string | null): QualificationStatus | null {
  if (stored === 'QUALIFIED' || stored === 'NOT_QUALIFIED') return stored;
  if (stored === 'PENDING_RANKING') return 'PENDING';
  return null;
}

/** pg returns `numeric` as a string; two decimals at most. */
export function decimal(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null;
}

// --- filters -----------------------------------------------------------------------------------

/** `%`, `_` and `\` are literal in a search term. */
export function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/**
 * The first calendar year of an exam cycle label (`2026-27` → 2026), the academic year April to
 * March of `examCycleOf` in the certificates module. Null for a malformed or inconsistent label.
 */
export function cycleStartYear(cycle: string): number | null {
  const match = /^(\d{4})-(\d{2})$/.exec(cycle);
  if (!match) return null;
  const start = Number(match[1]);
  return (start + 1) % 100 === Number(match[2]) ? start : null;
}

// --- calendar ----------------------------------------------------------------------------------

export interface CalendarEvent {
  readonly examId: string;
  readonly studentId: string;
  readonly examName: string;
  readonly levelName: string;
  readonly description: string | null;
  readonly startAt: Date;
  readonly endAt: Date;
  readonly timeZone: string;
  readonly location: string;
  /** The exam's last change: a re-download after a reschedule replaces the old event. */
  readonly updatedAt: Date;
  /** The exam's configuration version (bumped by every edit): the event's SEQUENCE. */
  readonly sequence: number;
  readonly now: Date;
}

/** RFC 5545 TEXT escaping: backslash, semicolon, comma and line breaks. */
function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Lines longer than 75 octets are folded (CRLF + space), never inside a UTF-8 sequence. */
function fold(line: string): string {
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const character of line) {
    const bytes = Buffer.byteLength(character);
    if (size + bytes > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += character;
    size += bytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/** The wall-clock fields of `at` in `timeZone`. */
function zonedParts(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '00';
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

/** `2026-11-15` in the zone. */
export function zonedDate(at: Date, timeZone: string): string {
  const p = zonedParts(at, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

/** `10:00:00` in the zone. */
export function zonedTime(at: Date, timeZone: string): string {
  const p = zonedParts(at, timeZone);
  return `${p.hour}:${p.minute}:${p.second}`;
}

/** `20261115T100000` in the zone (DTSTART;TZID=…). */
export function localStamp(at: Date, timeZone: string): string {
  const p = zonedParts(at, timeZone);
  return `${p.year}${p.month}${p.day}T${p.hour}${p.minute}${p.second}`;
}

/** `20261115T043000Z`. */
export function utcStamp(at: Date): string {
  return at
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

/** The zone's UTC offset at `at` as `+0530` / `-0400`. */
export function utcOffset(at: Date, timeZone: string): string {
  const p = zonedParts(at, timeZone);
  const wall = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute),
    Number(p.second),
  );
  const minutes = Math.round((wall - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
  const sign = minutes < 0 ? '-' : '+';
  const absolute = Math.abs(minutes);
  return `${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}${String(absolute % 60).padStart(2, '0')}`;
}

/**
 * A stable event id per exam and student: every download of the same exam is the same calendar
 * event (calendars update it instead of adding a copy). The student id is hashed, never exposed.
 */
export function calendarUid(examId: string, studentId: string): string {
  const student = createHash('sha256').update(studentId).digest('hex').slice(0, 16);
  return `exam-${examId}-${student}@oes`;
}

/**
 * A single-event iCalendar file (RFC 5545) with the times in the organization's zone. The
 * VTIMEZONE carries the zone's offset at the exam (exact for zones without daylight saving, such
 * as Asia/Kolkata, and correct at the exam's own time otherwise).
 */
export function buildCalendar(event: CalendarEvent): string {
  const offset = utcOffset(event.startAt, event.timeZone);
  const summary = `${event.examName} - ${event.levelName}`;
  const description = event.description?.trim()
    ? `${event.levelName} online examination. ${event.description.trim()}`
    : `${event.levelName} online examination.`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//OES//Online Examination System//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VTIMEZONE',
    `TZID:${event.timeZone}`,
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    `TZOFFSETFROM:${offset}`,
    `TZOFFSETTO:${offset}`,
    'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    `UID:${calendarUid(event.examId, event.studentId)}`,
    `DTSTAMP:${utcStamp(event.now)}`,
    `LAST-MODIFIED:${utcStamp(event.updatedAt)}`,
    `SEQUENCE:${String(Math.max(0, Math.floor(event.sequence)))}`,
    `DTSTART;TZID=${event.timeZone}:${localStamp(event.startAt, event.timeZone)}`,
    `DTEND;TZID=${event.timeZone}:${localStamp(event.endAt, event.timeZone)}`,
    `SUMMARY:${escapeText(summary)}`,
    `DESCRIPTION:${escapeText(description)}`,
    `LOCATION:${escapeText(event.location)}`,
    'STATUS:CONFIRMED',
    'TRANSP:OPAQUE',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeText(`${summary} starts in 30 minutes`)}`,
    'TRIGGER:-PT30M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

/** `level-1-abacus-championship.ics`: ASCII letters, digits and dashes only. */
export function calendarFileName(levelName: string, examName: string): string {
  const slug = `${levelName} ${examName}`
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
  return `${slug || 'exam'}.ics`;
}
