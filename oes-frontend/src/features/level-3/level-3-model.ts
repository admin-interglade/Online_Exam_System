import { normalizeApiError } from '@/services/api/api-error';
import {
  type ActiveStatus,
  type AdmitCardStatus,
  type AllocationStrategy,
  type AttendanceStatus,
  type Level3NotEligibleReason,
  REASON_MAX,
  REASON_MIN,
  type ShortlistCriteria,
  type ShortlistStatus,
  type SlotInput,
  type VenueInput,
} from '@/types/level-3';

/** Pure logic of the Level 3 screens (no React, no network). */

export const PAGE_SIZE_OPTIONS = [10, 25, 50] as const;

export type Level3Action =
  | 'load'
  | 'save'
  | 'generate'
  | 'publish'
  | 'venue'
  | 'slot'
  | 'allocate'
  | 'cards'
  | 'download'
  | 'confirm';

export interface Level3Failure {
  readonly title: string;
  readonly message: string;
  readonly issues: readonly string[];
}

const failure = (
  title: string,
  message: string,
  issues: readonly string[] = [],
): Level3Failure => ({
  title,
  message,
  issues,
});

/** Wording of every failure. Backend text is never shown, only the codes the contract defines. */
export function describeLevel3Failure(error: unknown, action: Level3Action): Level3Failure {
  const api = normalizeApiError(error);
  const issues = api.fieldErrors.map((entry) => entry.issue);
  switch (api.code) {
    case 'LEVEL2_NOT_PUBLISHED':
      return failure(
        'Level 2 results are not published',
        'The shortlist can only be generated from published Level 2 results.',
      );
    case 'VENUE_HAS_ALLOCATIONS':
      return failure(
        'The venue has students',
        'Students are allocated here, so it cannot be deleted. Deactivate it instead.',
      );
    case 'CAPACITY_BELOW_ALLOCATED':
      return failure(
        'Capacity is too low',
        'The capacity cannot be lower than the number of students already allocated.',
      );
    case 'ATTENDANCE_NOT_CONFIRMED':
      return failure(
        'Confirm your attendance first',
        'Your admit card is available once you have confirmed that you will attend.',
      );
    default:
      break;
  }
  switch (api.kind) {
    case 'unauthorized':
      return failure('Your session has ended', 'Sign in again, then repeat this action.');
    case 'forbidden':
      return failure('Not allowed', 'You do not have permission to do this.');
    case 'notFound':
      return failure(
        'Not found',
        action === 'download'
          ? 'There is no admit card to download yet.'
          : 'This item no longer exists. The latest data was loaded.',
      );
    case 'conflict':
      if (action === 'download') {
        return failure(
          'The admit card is not available yet',
          'Confirm your attendance first. The card can be downloaded once it has been published.',
        );
      }
      return failure(
        action === 'confirm' ? 'It cannot be confirmed now' : 'That is no longer possible',
        action === 'confirm'
          ? 'The confirmation window is closed or your allocation changed. Reload the page.'
          : 'The current state does not allow this, for example because of capacity or an existing allocation. The latest data was loaded: review it and try again.',
        issues,
      );
    case 'validation':
      return failure(
        'Check the entries',
        'The server did not accept the values. Review them and try again.',
        issues,
      );
    case 'network':
    case 'timeout':
      return failure(
        'No connection',
        'We could not reach the server. Check your connection and try again.',
      );
    default:
      return failure(
        action === 'load' ? "We couldn't load this" : 'That did not work',
        'Something went wrong on our side. Please try again later.',
      );
  }
}

// ---- Labels -------------------------------------------------------------------------------

type Tone = 'success' | 'info' | 'warning' | 'neutral' | 'error';

export const SHORTLIST_TEXT: Readonly<Record<ShortlistStatus, { label: string; tone: Tone }>> = {
  SHORTLISTED: { label: 'Shortlisted', tone: 'success' },
  NOT_SHORTLISTED: { label: 'Not shortlisted', tone: 'neutral' },
};

export const ATTENDANCE_TEXT: Readonly<Record<AttendanceStatus, { label: string; tone: Tone }>> = {
  PENDING: { label: 'Not confirmed', tone: 'warning' },
  CONFIRMED: { label: 'Confirmed', tone: 'success' },
};

export const CARD_TEXT: Readonly<Record<AdmitCardStatus, { label: string; tone: Tone }>> = {
  GENERATED: { label: 'Generated', tone: 'info' },
  PUBLISHED: { label: 'Published', tone: 'success' },
  SUPERSEDED: { label: 'Superseded', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'error' },
};

export const ACTIVE_TEXT: Readonly<Record<ActiveStatus, { label: string; tone: Tone }>> = {
  ACTIVE: { label: 'Active', tone: 'success' },
  INACTIVE: { label: 'Inactive', tone: 'neutral' },
};

export const STRATEGY_OPTIONS: readonly {
  value: AllocationStrategy;
  label: string;
  hint: string;
}[] = [
  { value: 'LOCATION', label: 'By location', hint: 'Match the student city with the venue city.' },
  { value: 'SCHOOL', label: 'By school', hint: 'Keep students of a school together.' },
  { value: 'CAPACITY', label: 'Fill by capacity', hint: 'Fill slots in order.' },
  { value: 'BALANCED', label: 'Balanced', hint: 'Spread students evenly across slots.' },
];

export const NOT_ELIGIBLE_TEXT: Readonly<Record<Level3NotEligibleReason, string>> = {
  LEVEL_2_NOT_QUALIFIED: 'You did not qualify in Level 2, so Level 3 is not open to you.',
  NOT_SHORTLISTED: 'You were not shortlisted for the Level 3 in-person exam.',
  SHORTLIST_NOT_PUBLISHED: 'The Level 3 shortlist has not been published yet. Check back soon.',
  OTHER: 'Level 3 is not available to you right now.',
};

export const SHORTLIST_OPTIONS = [
  { value: 'SHORTLISTED', label: 'Shortlisted' },
  { value: 'NOT_SHORTLISTED', label: 'Not shortlisted' },
] as const;

export const QUALIFICATION_OPTIONS = [
  { value: 'QUALIFIED', label: 'Qualified' },
  { value: 'NOT_QUALIFIED', label: 'Not qualified' },
] as const;

export const ATTENDANCE_OPTIONS = [
  { value: 'PENDING', label: 'Not confirmed' },
  { value: 'CONFIRMED', label: 'Confirmed' },
] as const;

export const CARD_OPTIONS = [
  { value: 'GENERATED', label: 'Generated' },
  { value: 'PUBLISHED', label: 'Published' },
  { value: 'SUPERSEDED', label: 'Superseded' },
  { value: 'CANCELLED', label: 'Cancelled' },
] as const;

// ---- Formatting ---------------------------------------------------------------------------

/** `2026-12-15` as "15 Dec 2026". The date is a calendar day, not an instant: no time zone. */
export function formatDay(value: string | null): string {
  if (!value) return '—';
  const [year, month, dayOfMonth] = value.split('-').map(Number);
  if (!year || !month || !dayOfMonth) return value;
  return new Date(Date.UTC(year, month - 1, dayOfMonth)).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** `09:00` as "9:00 AM". */
export function formatClock(value: string | null): string {
  if (!value) return '—';
  const [hour, minute] = value.split(':').map(Number);
  if (hour === undefined || minute === undefined || Number.isNaN(hour)) return value;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${String(twelve)}:${String(minute).padStart(2, '0')} ${suffix}`;
}

export const formatTimeRange = (start: string, end: string) =>
  `${formatClock(start)} – ${formatClock(end)}`;

export function formatInstant(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatScore(value: number | null): string {
  return value === null ? '—' : String(Math.round(value * 100) / 100);
}

// ---- Forms --------------------------------------------------------------------------------

export interface CriteriaValues {
  minimumScore: string;
  maximumRank: string;
}

export type CriteriaErrors = Partial<Record<keyof CriteriaValues, string>>;

export const criteriaToValues = (criteria: ShortlistCriteria): CriteriaValues => ({
  minimumScore: criteria.minimumScore === null ? '' : String(criteria.minimumScore),
  maximumRank: criteria.maximumRank === null ? '' : String(criteria.maximumRank),
});

export function validateCriteria(values: CriteriaValues): CriteriaErrors {
  const errors: CriteriaErrors = {};
  const score = values.minimumScore.trim();
  if (score !== '' && (!Number.isFinite(Number(score)) || Number(score) < 0)) {
    errors.minimumScore = 'Enter a score of 0 or more.';
  }
  const rank = values.maximumRank.trim();
  if (rank !== '' && (!/^\d+$/.test(rank) || Number(rank) < 1)) {
    errors.maximumRank = 'Enter a whole number of 1 or more.';
  }
  return errors;
}

export function toCriteria(
  values: CriteriaValues,
  previous?: ShortlistCriteria,
): ShortlistCriteria {
  const score = values.minimumScore.trim();
  const rank = values.maximumRank.trim();
  return {
    minimumScore: score === '' ? null : Number(score),
    maximumRank: rank === '' ? null : Number(rank),
    categoryCutoffs: previous?.categoryCutoffs ?? [],
  };
}

export interface VenueValues {
  name: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  capacity: string;
  contactPerson: string;
  contactNumber: string;
  contactEmail: string;
  status: ActiveStatus;
}

export type VenueErrors = Partial<Record<keyof VenueValues, string>>;

export const EMPTY_VENUE: VenueValues = {
  name: '',
  address: '',
  city: '',
  state: '',
  pincode: '',
  capacity: '',
  contactPerson: '',
  contactNumber: '',
  contactEmail: '',
  status: 'ACTIVE',
};

export function validateVenue(values: VenueValues, allocated = 0): VenueErrors {
  const errors: VenueErrors = {};
  for (const field of ['name', 'address', 'city', 'state'] as const) {
    if (values[field].trim() === '') errors[field] = 'Required.';
  }
  if (!/^\d{6}$/.test(values.pincode.trim())) errors.pincode = 'Enter a 6-digit PIN code.';
  const capacity = values.capacity.trim();
  if (!/^\d+$/.test(capacity) || Number(capacity) < 1) {
    errors.capacity = 'Enter a capacity of at least 1.';
  } else if (Number(capacity) < allocated) {
    errors.capacity = `${String(allocated)} students are already allocated here.`;
  }
  const email = values.contactEmail.trim();
  if (email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.contactEmail = 'Enter a valid email address.';
  }
  return errors;
}

const optional = (value: string) => (value.trim() === '' ? null : value.trim());

export function toVenueInput(values: VenueValues): VenueInput {
  return {
    name: values.name.trim(),
    address: values.address.trim(),
    city: values.city.trim(),
    state: values.state.trim(),
    pincode: values.pincode.trim(),
    capacity: Number(values.capacity),
    contactPerson: optional(values.contactPerson),
    contactNumber: optional(values.contactNumber),
    contactEmail: optional(values.contactEmail),
    status: values.status,
  };
}

export interface SlotValues {
  examDate: string;
  reportingTime: string;
  startTime: string;
  endTime: string;
  capacity: string;
}

export type SlotErrors = Partial<Record<keyof SlotValues, string>>;

export const EMPTY_SLOT: SlotValues = {
  examDate: '',
  reportingTime: '',
  startTime: '',
  endTime: '',
  capacity: '',
};

/** The same rules the server enforces, so the dialog can explain them before sending. */
export function validateSlot(values: SlotValues, venueCapacity: number, allocated = 0): SlotErrors {
  const errors: SlotErrors = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.examDate)) errors.examDate = 'Pick the exam date.';
  if (values.reportingTime === '') errors.reportingTime = 'Required.';
  if (values.startTime === '') errors.startTime = 'Required.';
  if (values.endTime === '') errors.endTime = 'Required.';
  if (!errors.startTime && !errors.endTime && values.endTime <= values.startTime) {
    errors.endTime = 'The end time must be after the start time.';
  }
  if (!errors.reportingTime && !errors.startTime && values.reportingTime > values.startTime) {
    errors.reportingTime = 'Reporting time cannot be after the start time.';
  }
  const capacity = values.capacity.trim();
  if (!/^\d+$/.test(capacity) || Number(capacity) < 1) {
    errors.capacity = 'Enter a capacity of at least 1.';
  } else if (Number(capacity) > venueCapacity) {
    errors.capacity = `A slot cannot hold more than the venue (${String(venueCapacity)}).`;
  } else if (Number(capacity) < allocated) {
    errors.capacity = `${String(allocated)} students are already allocated to this slot.`;
  }
  return errors;
}

export const toSlotInput = (values: SlotValues): SlotInput => ({
  examDate: values.examDate,
  reportingTime: values.reportingTime,
  startTime: values.startTime,
  endTime: values.endTime,
  capacity: Number(values.capacity),
});

export function validateReason(reason: string): string | undefined {
  const trimmed = reason.trim();
  if (trimmed.length < REASON_MIN) return `Enter at least ${String(REASON_MIN)} characters.`;
  if (trimmed.length > REASON_MAX) return `Keep it under ${String(REASON_MAX)} characters.`;
  return undefined;
}

/** A local `datetime-local` value as an ISO instant, or null when empty/invalid. */
export function localToIso(value: string): string | null {
  if (value.trim() === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** An ISO instant as a `datetime-local` value in the browser's zone. */
export function isoToLocal(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Saves a Blob as a file through a temporary link. */
export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
