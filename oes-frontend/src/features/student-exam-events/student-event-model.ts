import { eligibilityText } from '@/features/exam-scheduling/scheduling-model';
import { type StudentExamEvent } from '@/types/exam-scheduling';
import { type Tone } from '@/types/ui';

/**
 * Student-facing dates. The student endpoints send instants with an offset but not the
 * organization's zone name, so they are shown in the student's own zone with its name.
 */
export function formatStudentDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  // `dateStyle` cannot be combined with `timeZoneName`, so the parts are named one by one.
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

/** A slot's label, or its start time when it has none. */
export const studentSlotName = (slot: { label: string | null; startsAt: string }): string =>
  slot.label ?? `Slot at ${formatStudentDateTime(slot.startsAt)}`;

export interface StudentState {
  tone: Tone;
  label: string;
  detail: string;
}

/**
 * The one line that tells a student where they stand, chosen from the server's own fields (the
 * phase, registration state, eligibility and their registration). Nothing is computed from dates.
 */
export function studentState(event: StudentExamEvent): StudentState {
  const mine = event.myRegistration;
  if (event.phase === 'CANCELLED' || event.registrationState === 'CANCELLED') {
    return {
      tone: 'error',
      label: 'Event cancelled',
      detail: mine
        ? 'This exam was cancelled. Your registration is kept for the record.'
        : 'This exam was cancelled.',
    };
  }
  if (event.phase === 'COMPLETED') {
    return {
      tone: 'neutral',
      label: 'Completed',
      detail: mine
        ? 'This exam has finished. Your registration is kept for the record.'
        : 'This exam has finished.',
    };
  }
  if (mine) {
    if (mine.status === 'CANCELLED') {
      return {
        tone: 'error',
        label: 'Registration cancelled',
        detail: 'Your registration was cancelled.',
      };
    }
    if (mine.slot) {
      return mine.status === 'PENDING_PAYMENT'
        ? {
            tone: 'warning',
            label: 'Slot chosen, payment pending',
            detail: 'Your slot is held. Complete the payment to confirm your registration.',
          }
        : {
            tone: 'success',
            label: 'Registration confirmed',
            detail: 'You have a slot for this exam.',
          };
    }
    return {
      tone: 'warning',
      label: 'Registered, no slot yet',
      detail:
        event.allocationMode === 'SELF_SELECT'
          ? 'Choose a slot before the registration deadline.'
          : 'Your school or the administrators will assign your slot.',
    };
  }
  if (!event.eligibility.eligible) {
    return {
      tone: 'neutral',
      label: 'Not eligible',
      detail: `You cannot register for this exam: ${eligibilityText(event.eligibility.reason).toLowerCase()}.`,
    };
  }
  switch (event.registrationState) {
    case 'NOT_YET_OPEN':
      return {
        tone: 'info',
        label: 'Not yet open for registration',
        detail: 'Registration has not opened yet.',
      };
    case 'CLOSED':
      return {
        tone: 'warning',
        label: 'Registration deadline passed',
        detail: 'The registration deadline for this exam has passed.',
      };
    case 'UNAVAILABLE':
      return { tone: 'neutral', label: 'Event unavailable', detail: 'This exam is not available.' };
    case 'OPEN':
      return event.allocationMode === 'SELF_SELECT'
        ? { tone: 'success', label: 'Registration open', detail: 'You can choose a slot.' }
        : {
            tone: 'info',
            label: 'Registration open',
            detail: 'Your school or the administrators assign slots for this exam.',
          };
    default:
      return { tone: 'neutral', label: 'Unavailable', detail: '' };
  }
}

/** Whether the slot picker is offered. The backend still checks everything on booking. */
export function canChooseSlot(event: StudentExamEvent): boolean {
  return (
    event.allocationMode === 'SELF_SELECT' &&
    event.registrationState === 'OPEN' &&
    event.phase !== 'CANCELLED' &&
    event.eligibility.eligible &&
    (event.myRegistration === null || event.myRegistration.slot === null)
  );
}
