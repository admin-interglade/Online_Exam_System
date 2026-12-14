import { AppError } from '../../common/errors/app-error.js';
import { parseNumeric } from '../practice-tests/index.js';

/** Pure rules of the exam runner (no database, no HTTP). See docs/exam-runner-api.md. */

export const PALETTE_STATUSES = [
  'NOT_VISITED',
  'NOT_ANSWERED',
  'ANSWERED',
  'MARKED_FOR_REVIEW',
  'ANSWERED_MARKED_FOR_REVIEW',
] as const;
export type PaletteStatus = (typeof PALETTE_STATUSES)[number];

export const SUPPORTED_TYPES = ['SINGLE_CHOICE', 'TRUE_FALSE', 'NUMERIC'] as const;
export type QuestionType = (typeof SUPPORTED_TYPES)[number];

/** Seconds before the end at which the page warns the student. */
export const WARNING_THRESHOLDS_SECONDS = [600, 300, 60] as const;

export const MAX_PROCTOR_EVENTS = 200;

export const PROCTOR_EVENT_TYPES = [
  'FULLSCREEN_EXIT',
  'TAB_SWITCH',
  'WINDOW_BLUR',
  'COPY_PASTE',
  'CAMERA_DENIED',
  'CAMERA_LOST',
  'NETWORK_LOST',
  'NETWORK_DISCONNECTED',
  'NETWORK_RECONNECTED',
  'OTHER',
  'RIGHT_CLICK',
  'KEYBOARD_SHORTCUT',
  'WINDOW_RESIZE',
  'PAGE_RELOAD',
  'MULTIPLE_DISPLAYS',
  'AUDIO_ACTIVITY',
] as const;
export type ProctorEventType = (typeof PROCTOR_EVENT_TYPES)[number];

/**
 * Written by the server from the analysis of a webcam snapshot (docs/exam-monitoring-api.md),
 * never accepted from the browser: the evidence and the detection stay together.
 */
export const DETECTION_EVENT_TYPES = [
  'NO_FACE',
  'MULTIPLE_FACES',
  'FACE_TURNED_AWAY',
  'FACE_MISMATCH',
] as const;
export type DetectionEventType = (typeof DETECTION_EVENT_TYPES)[number];
export type RecordedEventType = ProctorEventType | DetectionEventType;

/** COPY_PASTE `metadata.action`. */
export const CLIPBOARD_ACTIONS = ['copy', 'cut', 'paste'] as const;

/**
 * KEYBOARD_SHORTCUT `metadata.shortcut`: the shortcuts the browser recognizes. PRINT_SCREEN is
 * reported after the fact (a browser cannot block a system screenshot); DEVTOOLS covers F12 and
 * Ctrl/Cmd+Shift+I/J/C (Cmd+Option on a Mac); the others are the browser's copy, cut, paste,
 * print, save and view-source commands.
 */
export const KEYBOARD_SHORTCUTS = [
  'COPY',
  'CUT',
  'PASTE',
  'PRINT',
  'SAVE',
  'VIEW_SOURCE',
  'DEVTOOLS',
  'PRINT_SCREEN',
] as const;

/**
 * The metadata a new browser event type accepts (key -> allowed values or 'number'). Unknown keys
 * are rejected for these types; the older types keep their free-form metadata.
 */
export const EVENT_METADATA_RULES: Partial<
  Record<ProctorEventType, Record<string, readonly string[] | 'number' | 'boolean'>>
> = {
  COPY_PASTE: { action: CLIPBOARD_ACTIONS },
  RIGHT_CLICK: {},
  KEYBOARD_SHORTCUT: { shortcut: KEYBOARD_SHORTCUTS },
  WINDOW_RESIZE: {
    width: 'number',
    height: 'number',
    screenWidth: 'number',
    screenHeight: 'number',
  },
  PAGE_RELOAD: { navigationType: ['reload', 'back_forward', 'navigate'] },
  MULTIPLE_DISPLAYS: { extended: 'boolean' },
  AUDIO_ACTIVITY: { durationSeconds: 'number', peakLevel: 'number' },
};

/** Why a metadata object does not fit its event type, or null when it does. */
export function metadataProblem(
  type: ProctorEventType,
  metadata: Record<string, string | number | boolean> | undefined,
): string | null {
  const rules = EVENT_METADATA_RULES[type];
  if (!rules || metadata === undefined) return null;
  // COPY_PASTE predates the rules: only `action` is checked, other keys stay allowed.
  const strict = type !== 'COPY_PASTE';
  for (const [key, value] of Object.entries(metadata)) {
    const rule = rules[key];
    if (rule === undefined) {
      if (strict) return `"${key}" is not allowed for ${type}`;
      continue;
    }
    if (rule === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100_000) {
        return `"${key}" must be a number from 0 to 100000`;
      }
    } else if (rule === 'boolean') {
      if (typeof value !== 'boolean') return `"${key}" must be true or false`;
    } else if (typeof value !== 'string' || !rule.includes(value)) {
      return `"${key}" must be one of ${rule.join(', ')}`;
    }
  }
  return null;
}

/** Written by the server only (a client sending one is a validation error). */
export const SERVER_EVENT_TYPES = ['EXAM_RESUMED', 'SESSION_STARTED', 'SESSION_ENDED'] as const;
export type ServerEventType = (typeof SERVER_EVENT_TYPES)[number];

/**
 * The events that count as proctoring violations (docs/exam-submission-api.md, decision 5). A
 * focus blur, a network outage, a resize, a reload, a second display and the session events are
 * not violations: they are recorded as signals for the reviewer (INFO or WARNING). A turned-away
 * face, a potential face mismatch and audio activity are not violations either: an automated
 * detection is never proof, so they are review signals (a mismatch is flagged CRITICAL).
 */
export const VIOLATION_TYPES = [
  'FULLSCREEN_EXIT',
  'TAB_SWITCH',
  'COPY_PASTE',
  'CAMERA_DENIED',
  'CAMERA_LOST',
  'NO_FACE',
  'MULTIPLE_FACES',
  'RIGHT_CLICK',
  'KEYBOARD_SHORTCUT',
] as const;
export const isViolation = (type: string): boolean =>
  (VIOLATION_TYPES as readonly string[]).includes(type);

export const sectionIdOf = (position: number) => `section-${String(position)}`;

export function paletteStatus(input: {
  visited: boolean;
  answered: boolean;
  marked: boolean;
}): PaletteStatus {
  if (input.answered) return input.marked ? 'ANSWERED_MARKED_FOR_REVIEW' : 'ANSWERED';
  if (input.marked) return 'MARKED_FOR_REVIEW';
  return input.visited ? 'NOT_ANSWERED' : 'NOT_VISITED';
}

export function optionLabel(index: number): string {
  return (
    String.fromCharCode(65 + (index % 26)) + (index >= 26 ? String(Math.floor(index / 26)) : '')
  );
}

/** SUBMITTED: the student's own finished attempt. INACTIVE: anything else that is not running. */
export type AttemptState = 'ACTIVE' | 'EXPIRED' | 'SUBMITTED' | 'INACTIVE';

export function stateOf(status: string, expiresAt: Date, now: Date): AttemptState {
  if (status === 'IN_PROGRESS') return now.getTime() >= expiresAt.getTime() ? 'EXPIRED' : 'ACTIVE';
  if (status === 'SUBMITTED' || status === 'AUTO_SUBMITTED') return 'SUBMITTED';
  return 'INACTIVE';
}

export function remainingSeconds(expiresAt: Date, now: Date): number {
  return Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / 1000));
}

/**
 * Severity of a new event. A violation is CRITICAL (flagged for review) from the `flagAfter`-th
 * violation of the attempt on, WARNING before that; a policy that is switched off never flags.
 * `priorViolations` is the number of violations stored before this event.
 */
export function proctorSeverity(
  type: RecordedEventType,
  priorViolations: number,
  policy: { enabled: boolean; flagAfter: number },
): 'INFO' | 'WARNING' | 'CRITICAL' {
  if (
    type === 'WINDOW_BLUR' ||
    type === 'NETWORK_LOST' ||
    type === 'NETWORK_DISCONNECTED' ||
    type === 'NETWORK_RECONNECTED' ||
    type === 'WINDOW_RESIZE'
  ) {
    return 'INFO';
  }
  if (type === 'FACE_MISMATCH') return 'CRITICAL';
  if (isViolation(type) && policy.enabled && priorViolations + 1 >= policy.flagAfter) {
    return 'CRITICAL';
  }
  return 'WARNING';
}

// --- answers --------------------------------------------------------------------------------

export type AnswerInput = { optionId: string } | { optionIds: string[] } | { text: string } | null;

export interface StoredAnswer {
  readonly optionIds: string[] | null;
  readonly text: string | null;
  readonly numeric: number | null;
}

const invalid = () => new AppError('INVALID_ANSWER');

/**
 * Checks an answer against the question and normalizes it. `null` clears the answer. Options must
 * belong to the question; numeric answers must be a finite number the practice rules can parse.
 */
export function normalizeAnswer(
  type: string,
  optionIds: readonly string[],
  answer: AnswerInput,
): StoredAnswer | null {
  if (answer === null) return null;
  if (type === 'NUMERIC') {
    if (!('text' in answer)) throw invalid();
    const typed = parseNumeric(answer.text);
    if (typed === null || !Number.isFinite(typed)) throw invalid();
    return { optionIds: null, text: answer.text.trim(), numeric: typed };
  }
  if (type !== 'SINGLE_CHOICE' && type !== 'TRUE_FALSE') throw invalid();
  let chosen: string | undefined;
  if ('optionId' in answer) chosen = answer.optionId;
  else if ('optionIds' in answer && answer.optionIds.length === 1) chosen = answer.optionIds[0];
  if (chosen === undefined || !optionIds.includes(chosen)) throw invalid();
  return { optionIds: [chosen], text: null, numeric: null };
}

// --- recovery (docs/exam-recovery-api.md) ----------------------------------------------------

/** A session whose last request is older than this is stale (the browser is gone). */
export const SESSION_STALE_MS = 60_000;
export const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
export const MAX_SYNC_ANSWERS = 100;

export type VersionDecision = 'ACCEPT' | 'DUPLICATE' | 'STALE';

/** The stored side of an answer, as read from `attempt_answers`. */
export interface StoredAnswerState {
  readonly answerVersion: number;
  readonly clientVersion: number | null;
  readonly optionIds: readonly string[] | null;
  readonly text: string | null;
  readonly answered: boolean;
  readonly updatedAt: Date | null;
}

/** What the student sees as the saved answer, or null. */
export function answerView(
  state: Pick<StoredAnswerState, 'optionIds' | 'text' | 'answered'> | undefined,
): { optionId: string } | { text: string } | null {
  if (!state?.answered) return null;
  const chosen = state.optionIds?.[0];
  if (chosen !== undefined) return { optionId: chosen };
  return state.text !== null ? { text: state.text } : null;
}

/** Whether a normalized incoming answer is the one already stored. */
export function sameAnswer(
  incoming: StoredAnswer | null,
  stored: StoredAnswerState | undefined,
): boolean {
  const current = answerView(stored);
  if (incoming === null) return current === null;
  if (current === null) return false;
  if ('optionId' in current) return incoming.optionIds?.[0] === current.optionId;
  return incoming.text === current.text;
}

/**
 * Stale-write protection. Without a client version the write is accepted (last write wins). With
 * one it must be higher than the highest accepted so far; the same version with the same answer
 * is a harmless repeat, the same version with another answer or a lower one is stale.
 */
export function decideVersion(
  clientVersion: number | null,
  incoming: StoredAnswer | null,
  stored: StoredAnswerState | undefined,
): VersionDecision {
  if (clientVersion === null || stored?.clientVersion == null) return 'ACCEPT';
  if (clientVersion > stored.clientVersion) return 'ACCEPT';
  if (clientVersion === stored.clientVersion && sameAnswer(incoming, stored)) return 'DUPLICATE';
  return 'STALE';
}

export type SessionOutcome = 'STARTED' | 'CONTINUED' | 'RESUMED';
