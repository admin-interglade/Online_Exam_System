import { normalizeApiError } from '@/services/api/api-error';
import {
  type MetadataValue,
  TIMELINE_EVENT_TYPES,
  type TimelineLinks,
} from '@/types/admin-support';
import { type Option, type Tone } from '@/types/ui';
import { safeHttpsUrl } from '@/utils/safe-url';

/** Pure logic of the support screens (no React, no network). */

export const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;
export const DEFAULT_LIMIT = 50;

// ---- Ids ------------------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type IdProblem = 'EMPTY' | 'INVALID';

/** Student and attempt ids are UUIDs. An empty or malformed id is refused before any request. */
export function checkId(value: string): { id: string } | { problem: IdProblem } {
  const id = value.trim();
  if (id === '') return { problem: 'EMPTY' };
  return UUID.test(id) ? { id } : { problem: 'INVALID' };
}

export function idMessage(problem: IdProblem, label: string): string {
  return problem === 'EMPTY'
    ? `Enter the ${label}.`
    : `The ${label} is not valid. It looks like 123e4567-e89b-12d3-a456-426614174000.`;
}

// ---- Labels ---------------------------------------------------------------------------------

/** `LEVEL_1` -> "Level 1". Anything else is shown as the server sent it. */
export function levelLabel(level: string): string {
  const match = /^LEVEL_(\d+)$/.exec(level);
  return match ? `Level ${match[1]}` : level;
}

/** `EXAM_STARTED` -> "Exam started": the label of a type the app has no text for. */
export function humanize(value: string): string {
  const spaced = value.toLowerCase().replace(/_/g, ' ').trim();
  return spaced === '' ? value : spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export const EVENT_TYPE_OPTIONS: readonly Option[] = TIMELINE_EVENT_TYPES.map((type) => ({
  value: type,
  label: humanize(type),
}));

interface StatusLook {
  readonly label: string;
  readonly tone: Tone;
}

const STATUS_LOOK: Readonly<Record<string, StatusLook>> = {
  SUCCESS: { label: 'Success', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'error' },
  WARNING: { label: 'Warning', tone: 'warning' },
  PENDING: { label: 'Pending', tone: 'neutral' },
  RECOVERED: { label: 'Recovered', tone: 'info' },
};

/** The look of the status the server sent; an unknown status is shown generically. */
export function statusLook(status: string): StatusLook {
  return STATUS_LOOK[status] ?? { label: humanize(status), tone: 'neutral' };
}

// ---- Times ----------------------------------------------------------------------------------

export function formatInstant(value: string | null, withSeconds = false): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: withSeconds ? 'medium' : 'short',
  });
}

/** A `datetime-local` value (local time) as an ISO instant; null when empty or invalid. */
export function localInputToIso(value: string): string | null {
  if (value.trim() === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** An ISO instant as a `datetime-local` value, for showing the active filter. */
export function isoToLocalInput(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// ---- Filters kept in the address ------------------------------------------------------------

export interface TimelineFilters {
  from: string | null;
  to: string | null;
  eventTypes: string[];
  page: number;
  limit: number;
}

const KNOWN_TYPES: ReadonlySet<string> = new Set(TIMELINE_EVENT_TYPES);

function positiveInt(value: string | null, fallback: number): number {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 ? number : fallback;
}

/** Reads the filters from the address; values that are not valid are ignored. */
export function filtersFromParams(params: URLSearchParams): TimelineFilters {
  const limit = positiveInt(params.get('limit'), DEFAULT_LIMIT);
  const from = params.get('from');
  const to = params.get('to');
  return {
    from: from && !Number.isNaN(new Date(from).getTime()) ? from : null,
    to: to && !Number.isNaN(new Date(to).getTime()) ? to : null,
    eventTypes: (params.get('eventType') ?? '')
      .split(',')
      .map((type) => type.trim())
      .filter((type) => KNOWN_TYPES.has(type)),
    page: positiveInt(params.get('page'), 1),
    limit: (PAGE_SIZE_OPTIONS as readonly number[]).includes(limit) ? limit : DEFAULT_LIMIT,
  };
}

export function filtersToParams(filters: TimelineFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  if (filters.eventTypes.length > 0) params.set('eventType', filters.eventTypes.join(','));
  if (filters.page > 1) params.set('page', String(filters.page));
  if (filters.limit !== DEFAULT_LIMIT) params.set('limit', String(filters.limit));
  return params;
}

/** `from` must not be after `to`. */
export function rangeProblem(from: string | null, to: string | null): string | null {
  if (from && to && new Date(from).getTime() > new Date(to).getTime()) {
    return 'The start time must be before the end time.';
  }
  return null;
}

// ---- Safe values ----------------------------------------------------------------------------

export function formatMetadataValue(value: MetadataValue): string {
  if (value === null) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

export interface SafeLink {
  label: string;
  href: string;
}

const LINK_LABELS: readonly (readonly [keyof TimelineLinks, string])[] = [
  ['dashboardUrl', 'Dashboard'],
  ['logsUrl', 'Logs'],
  ['traceUrl', 'Traces'],
  ['errorUrl', 'Error tracking'],
];

/** Only absolute https links the server provided become clickable; the app builds none. */
export function safeLinks(links: TimelineLinks): SafeLink[] {
  const result: SafeLink[] = [];
  for (const [key, label] of LINK_LABELS) {
    const href = safeHttpsUrl(links[key]);
    if (href) result.push({ label, href });
  }
  return result;
}

// ---- Failures -------------------------------------------------------------------------------

export type SupportFailureKind =
  'unauthorized' | 'forbidden' | 'notFound' | 'validation' | 'unavailable' | 'other';

export interface SupportFailure {
  kind: SupportFailureKind;
  title: string;
  message: string;
  /** The backend references to quote to Engineering. */
  correlationId: string | null;
  requestId: string | null;
}

export type SupportSubject = 'student' | 'attempt';

/** What a failed lookup says to the support user: never a stack trace or a server message. */
export function describeSupportFailure(error: unknown, subject: SupportSubject): SupportFailure {
  const api = normalizeApiError(error);
  const references = {
    correlationId: api.correlationId ?? null,
    requestId: api.requestId ?? null,
  };
  if (api.kind === 'unauthorized') {
    return {
      kind: 'unauthorized',
      title: 'Please sign in again',
      message: 'Your session has ended. Sign in to continue.',
      ...references,
    };
  }
  if (api.kind === 'forbidden') {
    return {
      kind: 'forbidden',
      title: 'Access denied',
      message:
        'Your account is not allowed to look up this information. Ask a portal administrator.',
      ...references,
    };
  }
  if (
    api.kind === 'notFound' ||
    api.code === 'STUDENT_NOT_FOUND' ||
    api.code === 'ATTEMPT_NOT_FOUND'
  ) {
    return {
      kind: 'notFound',
      title: subject === 'student' ? 'Student not found' : 'Attempt not found',
      message:
        subject === 'student'
          ? 'No student matches this ID, or the student is outside what you can see.'
          : 'No attempt matches this ID, or it is outside what you can see.',
      ...references,
    };
  }
  if (api.kind === 'validation') {
    return {
      kind: 'validation',
      title: 'Check the search',
      message: 'The ID or the filters are not valid. Correct them and search again.',
      ...references,
    };
  }
  const unavailableStatus = api.status === 502 || api.status === 503 || api.status === 504;
  if (api.kind === 'network' || api.kind === 'timeout' || unavailableStatus) {
    return {
      kind: 'unavailable',
      title: 'Service unavailable',
      message:
        api.kind === 'timeout'
          ? 'The server took too long to answer. Try again in a moment.'
          : 'The support service cannot be reached right now. Try again in a moment.',
      ...references,
    };
  }
  return {
    kind: 'other',
    title: 'Something went wrong',
    message: 'The lookup failed. Try again in a moment.',
    ...references,
  };
}

/** An id in the address that is not a UUID: refused before any request. */
export function invalidIdFailure(subject: SupportSubject): SupportFailure {
  return {
    kind: 'validation',
    title: 'Check the search',
    message: `The ${subject} ID is not valid. It looks like 123e4567-e89b-12d3-a456-426614174000.`,
    correlationId: null,
    requestId: null,
  };
}
