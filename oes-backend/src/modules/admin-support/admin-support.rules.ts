import { levelKey } from '../exam-attempts/exam-attempts.rules.js';

/**
 * Pure rules of the admin support lookup (docs/admin-support-api.md): the event vocabulary, how a
 * source row becomes a titled event, which metadata a type may carry, and the monitoring links.
 * Nothing here touches the database.
 */

export const TIMELINE_EVENT_TYPES = [
  'LOGIN_SUCCESS',
  'LOGIN_FAILED',
  'LOGOUT',
  'SESSION_REPLACED',
  'ELIGIBILITY_CHECKED',
  'EXAM_STARTED',
  'QUESTION_PAPER_LOADED',
  'ANSWER_SAVED',
  'ANSWER_SYNCED',
  'NETWORK_DISCONNECTED',
  'NETWORK_RECONNECTED',
  'EXAM_RESUMED',
  'SYSTEM_CHECK_FAILED',
  'FULLSCREEN_EXITED',
  'FULLSCREEN_ENTERED',
  'PROCTOR_EVENT',
  'PROCTOR_WARNING',
  'SNAPSHOT_PROCESSED',
  'SNAPSHOT_FAILED',
  'SUBMITTED_MANUAL',
  'SUBMITTED_TIMEOUT',
  'SUBMITTED_FORCED',
  'EVALUATION_QUEUED',
  'EVALUATION_COMPLETED',
  'EVALUATION_FAILED',
  'RESULT_PUBLISHED',
] as const;
export type TimelineEventType = (typeof TIMELINE_EVENT_TYPES)[number];

export const TIMELINE_STATUSES = ['SUCCESS', 'FAILED', 'WARNING', 'PENDING', 'RECOVERED'] as const;
export type TimelineStatus = (typeof TIMELINE_STATUSES)[number];

export const TIMELINE_SOURCES = [
  'RUNNER',
  'AUTH',
  'PROCTORING',
  'SUBMISSION',
  'EVALUATION',
  'RESULTS',
  'SYSTEM',
  'AUDIT',
] as const;
export type TimelineSource = (typeof TIMELINE_SOURCES)[number];

export const TIMELINE_LIMIT = { default: 50, max: 200 } as const;
/** Attempts of one student the list returns (newest first); more are flagged `truncated`. */
export const STUDENT_ATTEMPTS_LIMIT = 100;

const TITLES: Readonly<Record<TimelineEventType, string>> = {
  LOGIN_SUCCESS: 'Login successful',
  LOGIN_FAILED: 'Login failed',
  LOGOUT: 'Session ended',
  SESSION_REPLACED: 'Session replaced by another device',
  ELIGIBILITY_CHECKED: 'Exam eligibility checked',
  EXAM_STARTED: 'Exam started',
  QUESTION_PAPER_LOADED: 'Question paper prepared',
  ANSWER_SAVED: 'Answer saved',
  ANSWER_SYNCED: 'Answers synchronized',
  NETWORK_DISCONNECTED: 'Network disconnected',
  NETWORK_RECONNECTED: 'Network reconnected',
  EXAM_RESUMED: 'Exam resumed',
  SYSTEM_CHECK_FAILED: 'System check reported a problem',
  FULLSCREEN_EXITED: 'Fullscreen exited',
  FULLSCREEN_ENTERED: 'Fullscreen entered',
  PROCTOR_EVENT: 'Proctor event',
  PROCTOR_WARNING: 'Proctor warning',
  SNAPSHOT_PROCESSED: 'Proctor snapshot processed',
  SNAPSHOT_FAILED: 'Proctor snapshot processing failed',
  SUBMITTED_MANUAL: 'Exam submitted by the student',
  SUBMITTED_TIMEOUT: 'Exam submitted automatically (time ended)',
  SUBMITTED_FORCED: 'Exam submitted by a proctor',
  EVALUATION_QUEUED: 'Evaluation queued',
  EVALUATION_COMPLETED: 'Evaluation completed',
  EVALUATION_FAILED: 'Evaluation failed',
  RESULT_PUBLISHED: 'Result published',
};

/** Proctoring event types in words a support user can read. */
const PROCTOR_WORDS: Readonly<Record<string, string>> = {
  TAB_SWITCH: 'Browser tab switched',
  WINDOW_BLUR: 'Exam window lost focus',
  FULLSCREEN_EXIT: 'Fullscreen exited',
  COPY_PASTE: 'Clipboard used',
  NO_FACE: 'Face not detected',
  MULTIPLE_FACES: 'More than one face detected',
  FACE_TURNED_AWAY: 'Face turned away from the camera',
  FACE_MISMATCH: 'Face did not match the profile photo',
  CAMERA_DENIED: 'Camera access denied',
  CAMERA_LOST: 'Camera connection lost',
  NETWORK_LOST: 'Network connection lost',
  NETWORK_DISCONNECTED: 'Network connection lost',
  NETWORK_RECONNECTED: 'Network connection restored',
  RIGHT_CLICK: 'Right-click used',
  KEYBOARD_SHORTCUT: 'Keyboard shortcut used',
  WINDOW_RESIZE: 'Window resized',
  PAGE_RELOAD: 'Page reloaded',
  MULTIPLE_DISPLAYS: 'More than one display detected',
  AUDIO_ACTIVITY: 'Audio activity detected',
  CONCURRENT_SESSION_BLOCKED: 'A second sign-in was blocked',
  CONCURRENT_SESSION_TERMINATED: 'The earlier sign-in was ended by a second device',
  EXAM_RESUMED: 'Exam resumed',
  OTHER: 'Other proctor event',
};

/**
 * The metadata keys each event type may carry (decision 4): everything else is dropped before
 * the sanitizer runs. Values are scalars only (string, number, boolean).
 */
const METADATA_KEYS: Readonly<Record<TimelineEventType, readonly string[]>> = {
  LOGIN_SUCCESS: ['role'],
  LOGIN_FAILED: ['role', 'failureReason'],
  LOGOUT: ['reason'],
  SESSION_REPLACED: ['reason', 'eventType', 'severity'],
  ELIGIBILITY_CHECKED: ['action'],
  EXAM_STARTED: ['attemptNumber'],
  QUESTION_PAPER_LOADED: ['questionCount'],
  ANSWER_SAVED: ['questionNumber', 'version', 'markedForReview'],
  ANSWER_SYNCED: [],
  NETWORK_DISCONNECTED: ['eventType', 'severity', 'origin'],
  NETWORK_RECONNECTED: ['eventType', 'severity', 'origin'],
  EXAM_RESUMED: ['eventType', 'severity', 'origin', 'action'],
  SYSTEM_CHECK_FAILED: ['overallStatus'],
  FULLSCREEN_EXITED: ['eventType', 'severity', 'origin', 'sectionPosition'],
  FULLSCREEN_ENTERED: [],
  PROCTOR_EVENT: ['eventType', 'severity', 'confidence', 'sectionPosition', 'origin', 'action'],
  PROCTOR_WARNING: ['eventType', 'severity', 'confidence', 'sectionPosition', 'origin', 'action'],
  SNAPSHOT_PROCESSED: ['trigger', 'analysisStatus'],
  SNAPSHOT_FAILED: ['trigger', 'analysisStatus'],
  SUBMITTED_MANUAL: ['answered', 'unanswered', 'markedForReview'],
  SUBMITTED_TIMEOUT: ['answered', 'unanswered', 'markedForReview'],
  SUBMITTED_FORCED: ['answered', 'unanswered', 'markedForReview'],
  EVALUATION_QUEUED: ['kind', 'answerKeyVersion'],
  EVALUATION_COMPLETED: ['kind', 'answerKeyVersion', 'attempts'],
  EVALUATION_FAILED: ['kind', 'answerKeyVersion', 'attempts', 'errorCode'],
  RESULT_PUBLISHED: ['outcome'],
};

const SCALAR = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

const MAX_STRING = 100;

/** Keeps only the allow-listed scalar keys of a type, with strings cut to a safe length. */
export function allowedMetadata(
  type: TimelineEventType,
  raw: Record<string, unknown> | null,
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!raw) return out;
  for (const key of METADATA_KEYS[type]) {
    const value = raw[key];
    if (!SCALAR(value)) continue;
    out[key] = typeof value === 'string' ? value.slice(0, MAX_STRING) : value;
  }
  return out;
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const number = (value: unknown): number | null => (typeof value === 'number' ? value : null);

/** A one-line description, built only from the allow-listed metadata. */
export function describeEvent(
  type: TimelineEventType,
  metadata: Record<string, string | number | boolean>,
): string | null {
  switch (type) {
    case 'LOGIN_FAILED': {
      const reason = text(metadata.failureReason);
      return reason ? `Reason: ${reason.toLowerCase().replace(/_/g, ' ')}.` : null;
    }
    case 'LOGOUT':
    case 'SESSION_REPLACED': {
      const reason = text(metadata.reason);
      if (reason) return `Reason: ${reason.toLowerCase().replace(/_/g, ' ')}.`;
      return PROCTOR_WORDS[text(metadata.eventType) ?? ''] ?? null;
    }
    case 'EXAM_STARTED':
      return number(metadata.attemptNumber) === null
        ? null
        : `Attempt ${String(metadata.attemptNumber)} started.`;
    case 'QUESTION_PAPER_LOADED':
      return number(metadata.questionCount) === null
        ? null
        : `${String(metadata.questionCount)} questions in the paper.`;
    case 'ANSWER_SAVED':
      return `Question ${String(metadata.questionNumber ?? '?')} saved (version ${String(
        metadata.version ?? '?',
      )})${metadata.markedForReview === true ? ', marked for review' : ''}.`;
    case 'SYSTEM_CHECK_FAILED':
      return `Overall result: ${String(metadata.overallStatus ?? 'unknown').toLowerCase()}.`;
    case 'SNAPSHOT_PROCESSED':
    case 'SNAPSHOT_FAILED':
      return `Analysis status: ${String(metadata.analysisStatus ?? 'unknown').toLowerCase()}.`;
    case 'SUBMITTED_MANUAL':
    case 'SUBMITTED_TIMEOUT':
    case 'SUBMITTED_FORCED':
      return `${String(metadata.answered ?? 0)} answered, ${String(
        metadata.unanswered ?? 0,
      )} unanswered, ${String(metadata.markedForReview ?? 0)} marked for review.`;
    case 'EVALUATION_FAILED':
      return metadata.errorCode ? `Error code: ${String(metadata.errorCode)}.` : null;
    case 'RESULT_PUBLISHED':
      return metadata.outcome ? `Outcome: ${String(metadata.outcome).toLowerCase()}.` : null;
    case 'NETWORK_DISCONNECTED':
    case 'NETWORK_RECONNECTED':
    case 'EXAM_RESUMED':
    case 'FULLSCREEN_EXITED':
    case 'PROCTOR_EVENT':
    case 'PROCTOR_WARNING': {
      const word = PROCTOR_WORDS[text(metadata.eventType) ?? ''];
      if (word) return word + '.';
      const action = text(metadata.action);
      return action ? `Recorded action: ${action}.` : null;
    }
    default:
      return null;
  }
}

export function titleFor(type: TimelineEventType, metadata: Record<string, unknown>): string {
  // A proctor event is more useful named by what happened than by the generic title.
  if (type === 'PROCTOR_WARNING' || type === 'PROCTOR_EVENT') {
    const word = PROCTOR_WORDS[text(metadata.eventType) ?? ''];
    if (word) return type === 'PROCTOR_WARNING' ? `Proctor warning: ${word}` : word;
  }
  return TITLES[type];
}

export function isTimelineType(value: string): value is TimelineEventType {
  return (TIMELINE_EVENT_TYPES as readonly string[]).includes(value);
}

export function isTimelineStatus(value: string): value is TimelineStatus {
  return (TIMELINE_STATUSES as readonly string[]).includes(value);
}

export function isTimelineSource(value: string): value is TimelineSource {
  return (TIMELINE_SOURCES as readonly string[]).includes(value);
}

/** `Level 1` / `level-1` / `LEVEL_1` become `LEVEL_1`; a code that is not a level falls back to the sequence. */
export function examLevel(code: string, sequence: number): string {
  const key = levelKey(code);
  return /^LEVEL_\d+$/.test(key) ? key : `LEVEL_${sequence}`;
}

/** "Asha Sharma Rao" becomes "A. S. R." (never the full name). */
export function displayInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '—';
  return parts.map((part) => `${part.charAt(0).toUpperCase()}.`).join(' ');
}

export interface LinkBases {
  readonly grafana: string | null;
  readonly logs: string | null;
  readonly trace: string | null;
  readonly sentry: string | null;
}

export interface SupportLinks {
  readonly dashboardUrl?: string;
  readonly logsUrl?: string;
  readonly traceUrl?: string;
  readonly errorUrl?: string;
}

const httpsBase = (base: string | null): string | null => {
  if (!base) return null;
  try {
    const url = new URL(base);
    return url.protocol === 'https:' ? url.toString().replace(/\/+$/, '') : null;
  } catch {
    return null;
  }
};

/**
 * Monitoring links for one attempt, built only from configured https base URLs (decision 7).
 * The frontend never builds a monitoring URL; a link that is not configured is simply absent.
 */
export function supportLinks(bases: LinkBases, attemptId: string): SupportLinks {
  const grafana = httpsBase(bases.grafana);
  const logs = httpsBase(bases.logs);
  const trace = httpsBase(bases.trace);
  const sentry = httpsBase(bases.sentry);
  const query = encodeURIComponent(`attemptId:"${attemptId}"`);
  return {
    ...(grafana ? { dashboardUrl: `${grafana}/d/oes-exam-operations` } : {}),
    ...(logs ? { logsUrl: `${logs}/?q=${query}` } : {}),
    ...(trace ? { traceUrl: `${trace}/search?service=oes-api&tags=${query}` } : {}),
    ...(sentry
      ? { errorUrl: `${sentry}/issues/?query=${encodeURIComponent(`attemptId:${attemptId}`)}` }
      : {}),
  };
}
