/**
 * Pure rules of exam scheduling (ADR 0021, docs/exam-scheduling-api.md). No database, no
 * clock: callers pass `now`. The SQL phase filter in the repository mirrors `derivePhase`.
 */

export const ALLOCATION_MODES = ['ADMIN_ASSIGNED', 'SELF_SELECT'] as const;
export type AllocationMode = (typeof ALLOCATION_MODES)[number];

export const PHASES = [
  'DRAFT',
  'SCHEDULED',
  'REGISTRATION_OPEN',
  'REGISTRATION_CLOSED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
] as const;
export type Phase = (typeof PHASES)[number];

export const REGISTRATION_STATES = [
  'NOT_YET_OPEN',
  'OPEN',
  'CLOSED',
  'CANCELLED',
  'UNAVAILABLE',
] as const;
export type RegistrationState = (typeof REGISTRATION_STATES)[number];

export const SLOT_STATUSES = ['OPEN', 'FULL', 'CANCELLED'] as const;
export type SlotStatus = (typeof SLOT_STATUSES)[number];

export const ELIGIBILITY_REASONS = [
  'ACCOUNT_INACTIVE',
  'NOT_ELIGIBLE_CATEGORY',
  'CATEGORY_REVIEW_PENDING',
  'AGE_OUT_OF_RANGE',
  'ALREADY_ASSIGNED',
] as const;
export type EligibilityReason = (typeof ELIGIBILITY_REASONS)[number];

export const SCHEDULING_LIMITS = {
  maxSlotCapacity: 100_000,
  maxAssignBatch: 500,
  maxReasonLength: 500,
  maxNameLength: 200,
  maxSlotLabelLength: 100,
} as const;

/** Statuses that are written by this module or by the legacy flow and are "live". */
const LIVE_STATUSES: readonly string[] = ['PUBLISHED', 'SCHEDULED'];

export interface Issue {
  readonly field: string;
  readonly message: string;
}

export interface ExamDates {
  readonly status: string;
  readonly starts_at: Date | null;
  readonly ends_at: Date | null;
  readonly registration_opens_at: Date | null;
  readonly registration_closes_at: Date | null;
}

/**
 * The lifecycle phase, decided only here and in the SQL twin. Precedence once an event is live:
 * ended, started, deadline passed, not yet open, otherwise open.
 */
export function derivePhase(exam: ExamDates, now: Date): Phase {
  if (exam.status === 'DRAFT') return 'DRAFT';
  if (exam.status === 'CANCELLED') return 'CANCELLED';
  if (!LIVE_STATUSES.includes(exam.status)) return 'COMPLETED';
  const at = now.getTime();
  if (exam.ends_at && exam.ends_at.getTime() <= at) return 'COMPLETED';
  if (exam.starts_at && exam.starts_at.getTime() <= at) return 'IN_PROGRESS';
  if (exam.registration_closes_at && exam.registration_closes_at.getTime() <= at) {
    return 'REGISTRATION_CLOSED';
  }
  if (exam.registration_opens_at && exam.registration_opens_at.getTime() > at) return 'SCHEDULED';
  return 'REGISTRATION_OPEN';
}

export function registrationStateOf(status: string, phase: Phase): RegistrationState {
  if (phase === 'CANCELLED') return 'CANCELLED';
  if (phase === 'DRAFT' || status === 'ARCHIVED') return 'UNAVAILABLE';
  if (phase === 'SCHEDULED') return 'NOT_YET_OPEN';
  if (phase === 'REGISTRATION_OPEN') return 'OPEN';
  return 'CLOSED';
}

/** A slot is FULL once its registered count reaches its capacity. */
export function slotStatusOf(
  stored: 'OPEN' | 'CANCELLED',
  registered: number,
  capacity: number,
): SlotStatus {
  if (stored === 'CANCELLED') return 'CANCELLED';
  return registered >= capacity ? 'FULL' : 'OPEN';
}

export function remainingCapacity(
  stored: 'OPEN' | 'CANCELLED',
  registered: number,
  capacity: number,
): number {
  return stored === 'CANCELLED' ? 0 : Math.max(0, capacity - registered);
}

export interface EventWindow {
  readonly startsAt: Date | null;
  readonly endsAt: Date | null;
  readonly registrationOpensAt: Date | null;
  readonly registrationClosesAt: Date | null;
}

/**
 * Window and deadline rules checked on every save. Only pairs of values that are both present
 * are compared, so a partial legacy exam can still be edited. `endsAt > startsAt`; the deadline
 * is not after the start; the opening is before the deadline.
 */
export function windowIssues(window: EventWindow): Issue[] {
  const issues: Issue[] = [];
  const { startsAt, endsAt, registrationOpensAt, registrationClosesAt } = window;
  if (startsAt && endsAt && startsAt.getTime() >= endsAt.getTime()) {
    issues.push({ field: 'endsAt', message: 'The end must be after the start.' });
  }
  if (registrationClosesAt && startsAt && registrationClosesAt.getTime() > startsAt.getTime()) {
    issues.push({
      field: 'registrationClosesAt',
      message: 'The registration deadline cannot be after the exam starts.',
    });
  }
  if (
    registrationOpensAt &&
    registrationClosesAt &&
    registrationOpensAt.getTime() >= registrationClosesAt.getTime()
  ) {
    issues.push({
      field: 'registrationOpensAt',
      message: 'Registration must open before the deadline.',
    });
  }
  return issues;
}

/** Extra rules when a draft becomes scheduled (PUBLISHED). */
export function scheduleIssues(input: {
  readonly window: EventWindow;
  readonly hasTemplate: boolean;
  readonly allocationMode: AllocationMode;
  readonly openSlotCount: number;
  readonly now: Date;
}): Issue[] {
  const { window } = input;
  const issues: Issue[] = [];
  if (!input.hasTemplate) {
    issues.push({ field: 'templateVersionId', message: 'Choose a published exam template.' });
  }
  if (!window.startsAt) issues.push({ field: 'startsAt', message: 'Set the start of the exam.' });
  if (!window.endsAt) issues.push({ field: 'endsAt', message: 'Set the end of the exam.' });
  if (!window.registrationClosesAt) {
    issues.push({ field: 'registrationClosesAt', message: 'Set the registration deadline.' });
  }
  if (window.endsAt && window.endsAt.getTime() <= input.now.getTime()) {
    issues.push({ field: 'endsAt', message: 'The exam window must end in the future.' });
  }
  issues.push(...windowIssues(window));
  if (input.allocationMode === 'SELF_SELECT' && input.openSlotCount < 1) {
    issues.push({
      field: 'slots',
      message: 'Add at least one slot: students choose their own slot.',
    });
  }
  return issues;
}

/** Slot rules: inside the event window, a positive capacity. Times of a slot are valid pairs. */
export function slotIssues(input: {
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly capacity: number;
  readonly eventStartsAt: Date | null;
  readonly eventEndsAt: Date | null;
}): Issue[] {
  const issues: Issue[] = [];
  if (input.endsAt.getTime() <= input.startsAt.getTime()) {
    issues.push({ field: 'endsAt', message: 'The slot must end after it starts.' });
  }
  if (input.eventStartsAt && input.startsAt.getTime() < input.eventStartsAt.getTime()) {
    issues.push({ field: 'startsAt', message: 'The slot must start within the exam window.' });
  }
  if (input.eventEndsAt && input.endsAt.getTime() > input.eventEndsAt.getTime()) {
    issues.push({ field: 'endsAt', message: 'The slot must end within the exam window.' });
  }
  if (
    !Number.isInteger(input.capacity) ||
    input.capacity < 1 ||
    input.capacity > SCHEDULING_LIMITS.maxSlotCapacity
  ) {
    issues.push({
      field: 'capacity',
      message: `The capacity must be a whole number from 1 to ${String(SCHEDULING_LIMITS.maxSlotCapacity)}.`,
    });
  }
  return issues;
}

export interface SlotTimes {
  readonly id: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

export type SlotHandling = 'KEEP' | 'SHIFT';

export interface RescheduleImpact {
  /** Slots with the times they would have after the change (shifted for `SHIFT`). */
  readonly slots: readonly SlotTimes[];
  readonly conflicts: readonly { slotId: string; startsAt: Date; endsAt: Date; reason: string }[];
  readonly shiftedSlotCount: number;
}

/**
 * Where the slots end up and which would leave the new window. `SHIFT` moves every slot by the
 * same delta as the start of the exam; assignments stay with their slot either way.
 */
export function rescheduleImpact(input: {
  readonly slots: readonly SlotTimes[];
  readonly oldStartsAt: Date | null;
  readonly newStartsAt: Date | null;
  readonly newEndsAt: Date | null;
  readonly handling: SlotHandling;
}): RescheduleImpact {
  const delta =
    input.handling === 'SHIFT' && input.oldStartsAt && input.newStartsAt
      ? input.newStartsAt.getTime() - input.oldStartsAt.getTime()
      : 0;
  const slots = input.slots.map((slot) => ({
    id: slot.id,
    startsAt: new Date(slot.startsAt.getTime() + delta),
    endsAt: new Date(slot.endsAt.getTime() + delta),
  }));
  const conflicts: { slotId: string; startsAt: Date; endsAt: Date; reason: string }[] = [];
  for (const slot of slots) {
    if (input.newStartsAt && slot.startsAt.getTime() < input.newStartsAt.getTime()) {
      conflicts.push({
        slotId: slot.id,
        ...pick(slot),
        reason: 'Starts before the new exam window.',
      });
    } else if (input.newEndsAt && slot.endsAt.getTime() > input.newEndsAt.getTime()) {
      conflicts.push({ slotId: slot.id, ...pick(slot), reason: 'Ends after the new exam window.' });
    }
  }
  return { slots, conflicts, shiftedSlotCount: delta === 0 ? 0 : slots.length };
}

const pick = (slot: SlotTimes) => ({ startsAt: slot.startsAt, endsAt: slot.endsAt });

/** Pass marks copied from the template: total × percentage ÷ 100, two decimals; null without one. */
export function derivePassMarks(totalMarks: number, passPercentage: number | null): number | null {
  if (passPercentage === null) return null;
  return Math.round(((totalMarks * passPercentage) / 100) * 100) / 100;
}

/** `REG-` plus the first 8 characters of the registration id, upper case. */
export function formatReference(registrationId: string): string {
  return `REG-${registrationId.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

/** Event codes: `EV-YYYYMMDD-XXXX` from the start date (UTC) and four random characters. */
export function generateEventCode(startsAt: Date, random: () => number = Math.random): string {
  const date = startsAt.toISOString().slice(0, 10).replace(/-/g, '');
  const suffix = Array.from({ length: 4 }, () =>
    'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'.charAt(Math.floor(random() * 32)),
  ).join('');
  return `EV-${date}-${suffix}`;
}

/** Whole years on `onDate` (both `YYYY-MM-DD`-like instants compared by calendar date). */
export function ageOn(dateOfBirth: string, onDate: Date): number {
  const [year, month, day] = dateOfBirth.split('-').map(Number) as [number, number, number];
  let age = onDate.getUTCFullYear() - year;
  const monthDiff = onDate.getUTCMonth() + 1 - month;
  if (monthDiff < 0 || (monthDiff === 0 && onDate.getUTCDate() < day)) age -= 1;
  return age;
}

export interface EligibilityInput {
  readonly userStatus: string;
  readonly deactivated: boolean;
  readonly studentCategoryId: string | null;
  readonly categoryStatus: string;
  readonly dateOfBirth: string;
  readonly eventCategoryId: string;
  readonly eventAgeMin: number | null;
  readonly eventAgeMax: number | null;
  readonly eventStartsAt: Date | null;
}

export interface Eligibility {
  readonly eligible: boolean;
  readonly reason: EligibilityReason | null;
}

/** Server-side eligibility (decision 9). `ALREADY_ASSIGNED` is added by the caller. */
export function studentEligibility(input: EligibilityInput): Eligibility {
  const no = (reason: EligibilityReason): Eligibility => ({ eligible: false, reason });
  if (input.userStatus !== 'ACTIVE' || input.deactivated) return no('ACCOUNT_INACTIVE');
  // A student waiting for a category has none yet: say so before "wrong category".
  if (input.categoryStatus !== 'ASSIGNED') return no('CATEGORY_REVIEW_PENDING');
  if (input.studentCategoryId !== input.eventCategoryId) return no('NOT_ELIGIBLE_CATEGORY');
  if (input.eventAgeMin !== null && input.eventAgeMax !== null && input.eventStartsAt) {
    const age = ageOn(input.dateOfBirth, input.eventStartsAt);
    if (age < input.eventAgeMin || age > input.eventAgeMax) return no('AGE_OUT_OF_RANGE');
  }
  return { eligible: true, reason: null };
}

export const REASON_TEXT: Readonly<Record<EligibilityReason | 'OUT_OF_SCOPE', string>> = {
  ACCOUNT_INACTIVE: 'The student account is not active.',
  NOT_ELIGIBLE_CATEGORY: "The student's category does not match this exam.",
  CATEGORY_REVIEW_PENDING: "The student's category is still waiting for review.",
  AGE_OUT_OF_RANGE: "The student's age is outside the range of this exam.",
  ALREADY_ASSIGNED: 'This student is already assigned to a slot of this exam.',
  OUT_OF_SCOPE: 'This student could not be found.',
};

/** `CODE: readable text`, the format of `ASSIGNMENT_REJECTED` and `NOT_ELIGIBLE` details. */
export const reasonIssue = (reason: EligibilityReason | 'OUT_OF_SCOPE'): string =>
  `${reason}: ${REASON_TEXT[reason]}`;

/** A registration of a new booking: confirmed at once when the exam has no fee. */
export function newRegistrationStatus(feeAmount: number): 'CONFIRMED' | 'PENDING_PAYMENT' {
  return feeAmount > 0 ? 'PENDING_PAYMENT' : 'CONFIRMED';
}

/** Date and time for readers, in the organization's time zone, e.g. "15 January 2027, 09:00". */
export function formatInstant(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}
