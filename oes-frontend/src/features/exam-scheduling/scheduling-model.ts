import { type ApiError, normalizeApiError } from '@/services/api/api-error';
import {
  type AllocationMode,
  type EventPhase,
  type EventSlot,
  type EventSortField,
  type ExamEvent,
  type ExamEventDetail,
  type ExamEventQuery,
  type RegistrationState,
  type RegistrationStatus,
  type SlotHandling,
  type SlotInput,
  type SlotStatus,
} from '@/types/exam-scheduling';
import { type Tone } from '@/types/ui';
import { formatZonedDateTime } from '@/utils/date-time';
import { isoToZonedInput, zonedInputToIso } from '@/utils/zoned-time';

/* ---------- Labels ---------- */

/**
 * The headline status the ticket names (Draft, Scheduled, In progress, Completed, Cancelled),
 * chosen from the server's `phase`. The finer phase text is shown beside it.
 */
export const HEADLINE: Readonly<Record<EventPhase, { label: string; tone: Tone }>> = {
  DRAFT: { label: 'Draft', tone: 'neutral' },
  SCHEDULED: { label: 'Scheduled', tone: 'info' },
  REGISTRATION_OPEN: { label: 'Scheduled', tone: 'info' },
  REGISTRATION_CLOSED: { label: 'Scheduled', tone: 'info' },
  IN_PROGRESS: { label: 'In progress', tone: 'warning' },
  COMPLETED: { label: 'Completed', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'error' },
};

export const PHASE_LABEL: Readonly<Record<EventPhase, string>> = {
  DRAFT: 'Draft',
  SCHEDULED: 'Scheduled, registration not open yet',
  REGISTRATION_OPEN: 'Registration open',
  REGISTRATION_CLOSED: 'Registration closed',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

export const PHASE_OPTIONS = (Object.keys(PHASE_LABEL) as EventPhase[]).map((phase) => ({
  value: phase,
  label: PHASE_LABEL[phase],
}));

export const REGISTRATION_STATE_TEXT: Readonly<Record<RegistrationState, string>> = {
  NOT_YET_OPEN: 'Registration not open yet',
  OPEN: 'Registration open',
  CLOSED: 'Registration deadline passed',
  CANCELLED: 'Event cancelled',
  UNAVAILABLE: 'Registration unavailable',
};

export const ALLOCATION_LABEL: Readonly<Record<AllocationMode, string>> = {
  ADMIN_ASSIGNED: 'Assigned by administrators or schools',
  SELF_SELECT: 'Students select their own slot',
};

export const SLOT_STATUS_TEXT: Readonly<Record<SlotStatus, { label: string; tone: Tone }>> = {
  OPEN: { label: 'Available', tone: 'success' },
  FULL: { label: 'Full', tone: 'warning' },
  CANCELLED: { label: 'Cancelled', tone: 'error' },
};

export const REGISTRATION_STATUS_TEXT: Readonly<
  Record<RegistrationStatus, { label: string; tone: Tone }>
> = {
  CONFIRMED: { label: 'Registration confirmed', tone: 'success' },
  PENDING_PAYMENT: { label: 'Payment pending', tone: 'warning' },
  CANCELLED: { label: 'Registration cancelled', tone: 'error' },
};

/** Why a student cannot be assigned. A code this screen does not know is shown as sent. */
export const ELIGIBILITY_REASON_TEXT: Readonly<Record<string, string>> = {
  ACCOUNT_INACTIVE: 'Account is not active',
  NOT_ELIGIBLE_CATEGORY: 'Not in this exam’s category',
  CATEGORY_REVIEW_PENDING: 'Category is waiting for review',
  AGE_OUT_OF_RANGE: 'Age is outside the exam’s range',
  ALREADY_ASSIGNED: 'Already assigned to a slot',
  OUT_OF_SCOPE: 'Not available to you',
};

export function eligibilityText(reason: string | null): string {
  if (reason === null) return 'Eligible';
  return ELIGIBILITY_REASON_TEXT[reason] ?? reason.replace(/_/g, ' ').toLowerCase();
}

const CHANGE_KIND_TEXT: Readonly<Record<string, string>> = {
  SCHEDULED: 'Scheduled',
  RESCHEDULED: 'Rescheduled',
  CANCELLED: 'Cancelled',
  SLOT_CHANGED: 'Slot changed',
};

export const changeKindText = (kind: string): string =>
  CHANGE_KIND_TEXT[kind] ?? kind.charAt(0) + kind.slice(1).toLowerCase().replace(/_/g, ' ');

/* ---------- Formatting ---------- */

export function formatDateTime(iso: string | null, timeZone: string): string {
  if (!iso) return '—';
  if (Number.isNaN(new Date(iso).getTime())) return '—';
  try {
    return formatZonedDateTime(iso, timeZone, 'en-IN');
  } catch {
    return new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  }
}

/** "15 Jan 2027, 9:00 am – 6:00 pm" would hide a multi-day span, so both ends are shown. */
export const formatWindow = (startsAt: string, endsAt: string, timeZone: string): string =>
  `${formatDateTime(startsAt, timeZone)} to ${formatDateTime(endsAt, timeZone)}`;

export function slotName(slot: { label: string | null; startsAt: string }, timeZone: string) {
  return slot.label ?? `Slot at ${formatDateTime(slot.startsAt, timeZone)}`;
}

export const formatCount = (value: number | null): string =>
  value === null ? '—' : value.toLocaleString('en-IN');

export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${formatCount(count)} ${count === 1 ? one : many}`;

/** "12 students and 3 schools were queued for notification." Never claims delivery. */
export function queuedText(students: number, schools: number): string {
  return `${plural(students, 'student')} and ${plural(schools, 'school')} were queued for notification. Delivery is handled by the notification system.`;
}

/* ---------- List query in the URL ---------- */

export const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;
const DEFAULT_PAGE_SIZE = 20;
const SORT_FIELDS: readonly EventSortField[] = [
  'name',
  'startsAt',
  'registrationClosesAt',
  'createdAt',
];
const PHASES = Object.keys(PHASE_LABEL) as EventPhase[];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const DEFAULT_QUERY: ExamEventQuery = {
  q: '',
  categoryId: null,
  examLevelId: null,
  phase: null,
  from: null,
  to: null,
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  sort: { field: 'startsAt', direction: 'desc' },
};

const positiveInt = (value: string | null, fallback: number): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};
const matching = (value: string | null, pattern: RegExp) =>
  value !== null && pattern.test(value) ? value : null;

/** Unknown or malformed parameters fall back to defaults instead of reaching the API. */
export function readQuery(params: URLSearchParams): ExamEventQuery {
  const rawSort = params.get('sort') ?? '';
  const field = rawSort.replace(/^-/, '');
  const phase = params.get('phase');
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  const from = matching(params.get('from'), DAY_PATTERN);
  const to = matching(params.get('to'), DAY_PATTERN);
  const ordered = from !== null && to !== null && to >= from;
  return {
    q: (params.get('q') ?? '').slice(0, 100),
    categoryId: matching(params.get('categoryId'), UUID_PATTERN),
    examLevelId: matching(params.get('examLevelId'), UUID_PATTERN),
    phase: PHASES.includes(phase as EventPhase) ? (phase as EventPhase) : null,
    from: ordered ? from : null,
    to: ordered ? to : null,
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
    sort: SORT_FIELDS.includes(field as EventSortField)
      ? { field: field as EventSortField, direction: rawSort.startsWith('-') ? 'desc' : 'asc' }
      : DEFAULT_QUERY.sort,
  };
}

export function writeQuery(query: ExamEventQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q.trim() !== '') params.set('q', query.q);
  if (query.categoryId) params.set('categoryId', query.categoryId);
  if (query.examLevelId) params.set('examLevelId', query.examLevelId);
  if (query.phase) params.set('phase', query.phase);
  if (query.from && query.to) {
    params.set('from', query.from);
    params.set('to', query.to);
  }
  if (query.sort.field !== 'startsAt' || query.sort.direction !== 'desc') {
    params.set('sort', `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`);
  }
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

export const hasFilters = (query: ExamEventQuery): boolean =>
  query.q.trim() !== '' ||
  query.categoryId !== null ||
  query.examLevelId !== null ||
  query.phase !== null ||
  query.from !== null;

export const toSortField = (columnId: string): EventSortField =>
  SORT_FIELDS.includes(columnId as EventSortField) ? (columnId as EventSortField) : 'startsAt';

/* ---------- Event form ---------- */

export interface EventForm {
  name: string;
  categoryId: string | null;
  examLevelId: string | null;
  templateVersionId: string | null;
  /** `YYYY-MM-DDTHH:mm` in the organization's time zone. */
  startsAt: string;
  endsAt: string;
  registrationOpensAt: string;
  registrationClosesAt: string;
  allocationMode: AllocationMode;
}

export type EventField = keyof EventForm;
export type FieldErrors<K extends string> = Partial<Record<K, string>>;

export const NAME_MAX = 200;

export function eventFormFrom(event: ExamEventDetail | null, timeZone: string): EventForm {
  return {
    name: event?.name ?? '',
    categoryId: event?.category.id ?? null,
    examLevelId: event?.level.id ?? null,
    templateVersionId: event?.templateVersion?.versionId ?? null,
    startsAt: event ? isoToZonedInput(event.startsAt, timeZone) : '',
    endsAt: event ? isoToZonedInput(event.endsAt, timeZone) : '',
    registrationOpensAt: event?.registrationOpensAt
      ? isoToZonedInput(event.registrationOpensAt, timeZone)
      : '',
    registrationClosesAt: event?.registrationClosesAt
      ? isoToZonedInput(event.registrationClosesAt, timeZone)
      : '',
    allocationMode: event?.allocationMode ?? 'ADMIN_ASSIGNED',
  };
}

const validInstant = (value: string, timeZone: string): number | null => {
  const iso = zonedInputToIso(value, timeZone);
  return iso === null ? null : new Date(iso).getTime();
};

/** The rules of the contract (decision 4). The backend checks them again on save. */
export function validateEventForm(form: EventForm, timeZone: string): FieldErrors<EventField> {
  const errors: FieldErrors<EventField> = {};
  const name = form.name.trim();
  if (name === '') errors.name = 'Enter the event name.';
  else if (name.length > NAME_MAX) errors.name = `Use at most ${String(NAME_MAX)} characters.`;
  if (!form.categoryId) errors.categoryId = 'Choose a category.';
  if (!form.examLevelId) errors.examLevelId = 'Choose a level.';
  if (!form.templateVersionId) errors.templateVersionId = 'Choose an exam template.';

  const starts = form.startsAt === '' ? null : validInstant(form.startsAt, timeZone);
  const ends = form.endsAt === '' ? null : validInstant(form.endsAt, timeZone);
  const closes =
    form.registrationClosesAt === '' ? null : validInstant(form.registrationClosesAt, timeZone);
  const opens =
    form.registrationOpensAt === '' ? null : validInstant(form.registrationOpensAt, timeZone);

  if (form.startsAt === '') errors.startsAt = 'Enter the start date and time.';
  else if (starts === null) errors.startsAt = 'Enter a valid start date and time.';
  if (form.endsAt === '') errors.endsAt = 'Enter the end date and time.';
  else if (ends === null) errors.endsAt = 'Enter a valid end date and time.';
  else if (starts !== null && ends <= starts) {
    errors.endsAt = 'The end must be after the start.';
  }
  if (form.registrationClosesAt === '') {
    errors.registrationClosesAt = 'Enter the registration deadline.';
  } else if (closes === null) {
    errors.registrationClosesAt = 'Enter a valid registration deadline.';
  } else if (starts !== null && closes > starts) {
    errors.registrationClosesAt = 'The deadline cannot be after the exam starts.';
  }
  if (form.registrationOpensAt !== '') {
    if (opens === null) errors.registrationOpensAt = 'Enter a valid date and time.';
    else if (closes !== null && opens >= closes) {
      errors.registrationOpensAt = 'Registration must open before the deadline.';
    }
  }
  return errors;
}

/** The request body, with every instant in the organization's zone and its offset. */
export function eventInputFrom(form: EventForm, timeZone: string) {
  return {
    name: form.name.trim(),
    templateVersionId: form.templateVersionId ?? '',
    categoryId: form.categoryId ?? '',
    examLevelId: form.examLevelId ?? '',
    startsAt: zonedInputToIso(form.startsAt, timeZone) ?? '',
    endsAt: zonedInputToIso(form.endsAt, timeZone) ?? '',
    registrationOpensAt:
      form.registrationOpensAt === '' ? null : zonedInputToIso(form.registrationOpensAt, timeZone),
    registrationClosesAt: zonedInputToIso(form.registrationClosesAt, timeZone) ?? '',
    allocationMode: form.allocationMode,
  };
}

const EVENT_FIELDS: readonly EventField[] = [
  'name',
  'categoryId',
  'examLevelId',
  'templateVersionId',
  'startsAt',
  'endsAt',
  'registrationOpensAt',
  'registrationClosesAt',
  'allocationMode',
];

const MAX_ISSUE_LENGTH = 200;

/** Field problems the backend reported for a field of `fields`, with its own explanation. */
export function backendFieldErrors<K extends string>(
  error: ApiError,
  fields: readonly K[],
): FieldErrors<K> {
  const result: FieldErrors<K> = {};
  for (const item of error.fieldErrors) {
    const field = fields.find((name) => name === item.field);
    if (!field) continue;
    result[field] =
      item.issue.trim().slice(0, MAX_ISSUE_LENGTH) ||
      'The server did not accept this value. Check it and try again.';
  }
  return result;
}

export const eventFieldErrorsFrom = (error: ApiError) => backendFieldErrors(error, EVENT_FIELDS);

/* ---------- Slot form ---------- */

export interface SlotForm {
  label: string;
  startsAt: string;
  endsAt: string;
  capacity: string;
}
export type SlotField = keyof SlotForm;
export const SLOT_FIELDS: readonly SlotField[] = ['label', 'startsAt', 'endsAt', 'capacity'];
export const SLOT_LABEL_MAX = 100;

export function slotFormFrom(slot: EventSlot | null, timeZone: string): SlotForm {
  return {
    label: slot?.label ?? '',
    startsAt: slot ? isoToZonedInput(slot.startsAt, timeZone) : '',
    endsAt: slot ? isoToZonedInput(slot.endsAt, timeZone) : '',
    capacity: slot ? String(slot.capacity) : '',
  };
}

/** Times inside the event window, a positive whole capacity within the backend's limit. */
export function validateSlotForm(
  form: SlotForm,
  event: Pick<ExamEvent, 'startsAt' | 'endsAt'>,
  timeZone: string,
  maxCapacity: number,
): FieldErrors<SlotField> {
  const errors: FieldErrors<SlotField> = {};
  if (form.label.trim().length > SLOT_LABEL_MAX) {
    errors.label = `Use at most ${String(SLOT_LABEL_MAX)} characters.`;
  }
  const starts = form.startsAt === '' ? null : validInstant(form.startsAt, timeZone);
  const ends = form.endsAt === '' ? null : validInstant(form.endsAt, timeZone);
  const windowStart = new Date(event.startsAt).getTime();
  const windowEnd = new Date(event.endsAt).getTime();
  if (form.startsAt === '') errors.startsAt = 'Enter the slot start.';
  else if (starts === null) errors.startsAt = 'Enter a valid slot start.';
  else if (starts < windowStart || starts > windowEnd) {
    errors.startsAt = 'The slot must start within the exam window.';
  }
  if (form.endsAt === '') errors.endsAt = 'Enter the slot end.';
  else if (ends === null) errors.endsAt = 'Enter a valid slot end.';
  else if (starts !== null && ends <= starts) errors.endsAt = 'The end must be after the start.';
  else if (ends > windowEnd) errors.endsAt = 'The slot must end within the exam window.';

  const capacity = form.capacity.trim();
  if (capacity === '') errors.capacity = 'Enter the maximum capacity.';
  else if (!/^\d+$/.test(capacity) || Number(capacity) < 1) {
    errors.capacity = 'Enter a whole number of 1 or more.';
  } else if (Number(capacity) > maxCapacity) {
    errors.capacity = `The capacity cannot be more than ${formatCount(maxCapacity)}.`;
  }
  return errors;
}

export function slotInputFrom(form: SlotForm, timeZone: string): SlotInput {
  return {
    label: form.label.trim() === '' ? null : form.label.trim(),
    startsAt: zonedInputToIso(form.startsAt, timeZone) ?? '',
    endsAt: zonedInputToIso(form.endsAt, timeZone) ?? '',
    capacity: Number(form.capacity.trim()),
  };
}

/** Only the slot fields that changed, so an unchanged slot sends nothing it need not. */
export function slotChanges(form: SlotForm, slot: EventSlot, timeZone: string): Partial<SlotInput> {
  const next = slotInputFrom(form, timeZone);
  const changes: { -readonly [K in keyof SlotInput]?: SlotInput[K] } = {};
  if (next.label !== slot.label) changes.label = next.label;
  if (isoToZonedInput(slot.startsAt, timeZone) !== form.startsAt) changes.startsAt = next.startsAt;
  if (isoToZonedInput(slot.endsAt, timeZone) !== form.endsAt) changes.endsAt = next.endsAt;
  if (next.capacity !== slot.capacity) changes.capacity = next.capacity;
  return changes;
}

/* ---------- Reschedule form ---------- */

export interface RescheduleForm {
  startsAt: string;
  endsAt: string;
  registrationOpensAt: string;
  registrationClosesAt: string;
  slotHandling: SlotHandling;
  reason: string;
}
export type RescheduleField = keyof RescheduleForm;
export const RESCHEDULE_FIELDS: readonly RescheduleField[] = [
  'startsAt',
  'endsAt',
  'registrationOpensAt',
  'registrationClosesAt',
  'slotHandling',
  'reason',
];

export function rescheduleFormFrom(event: ExamEvent, timeZone: string): RescheduleForm {
  return {
    startsAt: isoToZonedInput(event.startsAt, timeZone),
    endsAt: isoToZonedInput(event.endsAt, timeZone),
    registrationOpensAt: event.registrationOpensAt
      ? isoToZonedInput(event.registrationOpensAt, timeZone)
      : '',
    registrationClosesAt: event.registrationClosesAt
      ? isoToZonedInput(event.registrationClosesAt, timeZone)
      : '',
    slotHandling: 'KEEP',
    reason: '',
  };
}

/** Which of the four instants differ from the saved event (minute precision). */
export function changedInstants(
  form: RescheduleForm,
  event: ExamEvent,
  timeZone: string,
): readonly ('startsAt' | 'endsAt' | 'registrationOpensAt' | 'registrationClosesAt')[] {
  const saved = rescheduleFormFrom(event, timeZone);
  return (['startsAt', 'endsAt', 'registrationOpensAt', 'registrationClosesAt'] as const).filter(
    (field) => form[field] !== saved[field],
  );
}

export function validateReschedule(
  form: RescheduleForm,
  event: ExamEvent,
  timeZone: string,
  maxReason: number,
): FieldErrors<RescheduleField> {
  const errors = validateEventForm(
    {
      name: event.name,
      categoryId: event.category.id,
      examLevelId: event.level.id,
      templateVersionId: event.templateVersion?.versionId ?? 'unchanged',
      startsAt: form.startsAt,
      endsAt: form.endsAt,
      registrationOpensAt: form.registrationOpensAt,
      registrationClosesAt: form.registrationClosesAt,
      allocationMode: event.allocationMode,
    },
    timeZone,
  );
  const result: FieldErrors<RescheduleField> = {
    ...(errors.startsAt ? { startsAt: errors.startsAt } : {}),
    ...(errors.endsAt ? { endsAt: errors.endsAt } : {}),
    ...(errors.registrationOpensAt ? { registrationOpensAt: errors.registrationOpensAt } : {}),
    ...(errors.registrationClosesAt ? { registrationClosesAt: errors.registrationClosesAt } : {}),
  };
  if (Object.keys(result).length === 0 && changedInstants(form, event, timeZone).length === 0) {
    result.startsAt = 'Change at least one date or time.';
  }
  const reason = form.reason.trim();
  if (reason === '') result.reason = 'Enter the reason for the change.';
  else if (reason.length > maxReason)
    result.reason = `Use at most ${String(maxReason)} characters.`;
  return result;
}

/** Only the instants that changed are sent. */
export function rescheduleInputFrom(form: RescheduleForm, event: ExamEvent, timeZone: string) {
  const changed = changedInstants(form, event, timeZone);
  const iso = (value: string) => zonedInputToIso(value, timeZone) ?? '';
  return {
    ...(changed.includes('startsAt') ? { startsAt: iso(form.startsAt) } : {}),
    ...(changed.includes('endsAt') ? { endsAt: iso(form.endsAt) } : {}),
    ...(changed.includes('registrationClosesAt')
      ? { registrationClosesAt: iso(form.registrationClosesAt) }
      : {}),
    ...(changed.includes('registrationOpensAt')
      ? {
          registrationOpensAt:
            form.registrationOpensAt === '' ? null : iso(form.registrationOpensAt),
        }
      : {}),
    slotHandling: form.slotHandling,
    reason: form.reason.trim(),
    expectedUpdatedAt: event.updatedAt,
  };
}

export function validateCancelReason(reason: string, maxReason: number): string | undefined {
  const text = reason.trim();
  if (text === '') return 'Enter the reason for cancelling.';
  if (text.length > maxReason) return `Use at most ${String(maxReason)} characters.`;
  return undefined;
}

/* ---------- Backend problems ---------- */

export type SchedulingAction =
  | 'save'
  | 'schedule'
  | 'reschedule'
  | 'cancel'
  | 'slot'
  | 'delete-slot'
  | 'assign'
  | 'move'
  | 'register'
  | 'load';

export interface SchedulingFailure {
  title: string;
  message: string;
  /** The server state changed or is unclear: re-read the event before trying again. */
  reload: boolean;
}

/** `CODE: readable text` (the contract's per-student issue format). */
export function parseIssue(issue: string): { code: string | null; text: string } {
  const match = /^([A-Z][A-Z_]+):\s*(.*)$/s.exec(issue.trim());
  return match ? { code: match[1] ?? null, text: match[2] ?? '' } : { code: null, text: issue };
}

const CODE_MESSAGES: Readonly<Record<string, { title: string; message: string; reload: boolean }>> =
  {
    REGISTRATION_CLOSED: {
      title: 'Registration has closed',
      message:
        'The registration deadline for this event has passed, so nothing more can be assigned.',
      reload: true,
    },
    EVENT_CANCELLED: {
      title: 'This event was cancelled',
      message: 'Registration and slot assignment are switched off. Existing records are kept.',
      reload: true,
    },
    EVENT_NOT_OPEN: {
      title: 'Registration is not open',
      message: 'The event is a draft or registration has not opened yet.',
      reload: true,
    },
    SLOT_UNAVAILABLE: {
      title: 'This slot is not available',
      message: 'The slot was cancelled or closed. Choose another slot.',
      reload: true,
    },
    ALREADY_REGISTERED: {
      title: 'Already registered',
      message: 'This student already has a slot for this event.',
      reload: true,
    },
    ALREADY_ASSIGNED: {
      title: 'Already in this slot',
      message: 'The student is already assigned to that slot. Choose a different one.',
      reload: true,
    },
    EVENT_LOCKED: {
      title: 'This change is not allowed any more',
      message:
        'The event is cancelled, ended or already scheduled, so this change can no longer be made. The latest details were loaded.',
      reload: true,
    },
    SLOT_CAPACITY_BELOW_ASSIGNED: {
      title: 'Capacity is too low',
      message:
        'The capacity cannot be lower than the number of students already assigned to this slot. Move students out first, or enter a higher number.',
      reload: true,
    },
    SLOT_HAS_ASSIGNMENTS: {
      title: 'This slot has students',
      message:
        'A slot with assigned students cannot be removed. Move them to another slot, or cancel the event.',
      reload: true,
    },
    RESCHEDULE_CONFLICTS_WITH_SLOTS: {
      title: 'Slots would leave the new window',
      message:
        'Some slots would fall outside the revised schedule. Change the dates, or choose to shift the slots with the event.',
      reload: false,
    },
    EVENT_NOT_SCHEDULABLE: {
      title: 'The event cannot be scheduled yet',
      message: 'Fix the problems listed below, then schedule it again.',
      reload: false,
    },
  };

/** The student-facing wording differs for the two races a student can lose. */
const REGISTER_MESSAGES: Readonly<Record<string, { title: string; message: string }>> = {
  SLOT_FULL: {
    title: 'That slot just filled up',
    message:
      'Someone else took the last place before your booking was confirmed. Availability has been refreshed: choose another slot.',
  },
  ALLOCATION_MODE_MISMATCH: {
    title: 'You cannot choose a slot for this event',
    message: 'Slots for this event are assigned by administrators or your school.',
  },
  NOT_ELIGIBLE: {
    title: 'You are not eligible for this event',
    message: 'Your account does not meet the requirements for this exam.',
  },
};

const ADMIN_MESSAGES: Readonly<Record<string, { title: string; message: string }>> = {
  SLOT_FULL: {
    title: 'The slot does not have room',
    message:
      'The selected students do not fit in the remaining capacity. Availability has been refreshed: choose fewer students or another slot.',
  },
  ALLOCATION_MODE_MISMATCH: {
    title: 'Students choose their own slots',
    message:
      'This event lets students select their slot, so administrators and schools cannot assign them.',
  },
};

/** Clear, actionable text for any failed call. Backend text is never shown verbatim. */
export function describeSchedulingFailure(
  error: unknown,
  action: SchedulingAction,
): SchedulingFailure {
  const failure = normalizeApiError(error);
  const code = failure.code ?? '';
  const known = CODE_MESSAGES[code];
  const specific = (action === 'register' ? REGISTER_MESSAGES : ADMIN_MESSAGES)[code];
  if (specific) return { ...specific, reload: true };
  if (known) return known;
  switch (failure.kind) {
    case 'unauthorized':
      return {
        title: 'Your session has ended',
        message: 'Sign in again, then repeat this action.',
        reload: false,
      };
    case 'forbidden':
      return {
        title: 'Not allowed',
        message: 'You do not have permission to do this.',
        reload: false,
      };
    case 'notFound':
      return {
        title: action === 'load' ? 'Not found' : 'No longer available',
        message:
          action === 'slot' || action === 'delete-slot'
            ? 'This slot or event no longer exists. Reload the event.'
            : 'This event could not be found. It may have been removed, or it is not available to you.',
        reload: false,
      };
    case 'conflict':
      return {
        title: 'The event changed',
        message:
          'Someone else changed this event, or its state no longer allows this. The latest details were loaded: review them and try again. Your entries are kept.',
        reload: true,
      };
    case 'validation':
      return {
        title: 'Some values were not accepted',
        message: 'Check the highlighted fields and try again. Your entries are kept.',
        reload: false,
      };
    case 'timeout':
    case 'network':
      return action === 'load'
        ? { title: 'We could not load this', message: failure.userMessage, reload: false }
        : {
            title: 'The result is unknown',
            message:
              'We could not confirm whether the change was saved. The latest details are being loaded: check them before you try again.',
            reload: true,
          };
    default:
      return {
        title: action === 'load' ? 'We could not load this' : 'The change was not made',
        message: failure.userMessage,
        reload: false,
      };
  }
}

/** The per-student reasons of a rejected assignment, keyed by student id. */
export function assignmentRejections(
  error: ApiError,
): Map<string, { code: string | null; text: string }> {
  const result = new Map<string, { code: string | null; text: string }>();
  for (const item of error.fieldErrors) {
    const match = /^studentIds\.(.+)$/.exec(item.field);
    if (match?.[1]) result.set(match[1], parseIssue(item.issue));
  }
  return result;
}
