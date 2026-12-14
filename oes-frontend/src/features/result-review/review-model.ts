import { normalizeApiError } from '@/services/api/api-error';
import {
  FLAG_SEVERITIES,
  type FlagSeverity,
  type LeaderboardStepStatus,
  type PublicationScope,
  type PublicationStatus,
  QUALIFICATION_STATUSES,
  type QualificationStatus,
  REVIEW_STATUSES,
  type ReviewDecision,
  type ReviewListQuery,
  type ReviewStage,
  type ReviewStatus,
} from '@/types/result-review';
import { type Tone } from '@/types/ui';
import { formatZonedDateTime } from '@/utils/date-time';
import { zonedInputToIso } from '@/utils/zoned-time';

/*
 * Pure helpers of the result review screens. Nothing here counts, scores or decides: statistics,
 * statuses, allowed decisions and blockers are always the server's. These only shape requests,
 * labels and form checks (which the server repeats).
 */

// --- Labels -----------------------------------------------------------------------------------

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  PENDING_EVALUATION: 'Pending evaluation',
  PENDING_REVIEW: 'Pending review',
  READY_TO_PUBLISH: 'Ready to publish',
  APPROVED: 'Approved',
  WITHHELD: 'Withheld',
  DISQUALIFIED: 'Disqualified',
  PUBLISHED: 'Published',
};

export const REVIEW_STATUS_TONES: Record<ReviewStatus, Tone> = {
  PENDING_EVALUATION: 'neutral',
  PENDING_REVIEW: 'warning',
  READY_TO_PUBLISH: 'info',
  APPROVED: 'success',
  WITHHELD: 'warning',
  DISQUALIFIED: 'error',
  PUBLISHED: 'primary',
};

export const STAGE_LABELS: Record<ReviewStage, string> = {
  AWAITING_EVALUATION: 'Awaiting evaluation',
  IN_REVIEW: 'In review',
  READY_TO_PUBLISH: 'Ready to publish',
  SCHEDULED: 'Publication scheduled',
  PARTIALLY_PUBLISHED: 'Partially published',
  PUBLISHED: 'Published',
};

export const STAGE_TONES: Record<ReviewStage, Tone> = {
  AWAITING_EVALUATION: 'neutral',
  IN_REVIEW: 'warning',
  READY_TO_PUBLISH: 'info',
  SCHEDULED: 'info',
  PARTIALLY_PUBLISHED: 'primary',
  PUBLISHED: 'success',
};

export const DECISION_LABELS: Record<ReviewDecision, string> = {
  APPROVE: 'Approve',
  WITHHOLD: 'Withhold',
  DISQUALIFY: 'Disqualify',
};

export const DECISION_PAST: Record<ReviewDecision, string> = {
  APPROVE: 'approved',
  WITHHOLD: 'withheld',
  DISQUALIFY: 'disqualified',
};

export const SEVERITY_LABELS: Record<FlagSeverity, string> = {
  WARNING: 'Warning',
  CRITICAL: 'Critical',
};

export const SEVERITY_TONES: Record<FlagSeverity, Tone> = { WARNING: 'warning', CRITICAL: 'error' };

export const QUALIFICATION_LABELS: Record<QualificationStatus, string> = {
  PENDING_RANKING: 'Pending ranking',
  QUALIFIED: 'Qualified',
  NOT_QUALIFIED: 'Not qualified',
};

export const PUBLICATION_STATUS_LABELS: Record<PublicationStatus, string> = {
  SCHEDULED: 'Scheduled',
  PROCESSING: 'Publishing',
  PUBLISHED: 'Published',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  NOT_PUBLISHED: 'Not published',
};

export const PUBLICATION_STATUS_TONES: Record<PublicationStatus, Tone> = {
  SCHEDULED: 'info',
  PROCESSING: 'info',
  PUBLISHED: 'success',
  FAILED: 'error',
  CANCELLED: 'neutral',
  NOT_PUBLISHED: 'neutral',
};

export const LEADERBOARD_STEP_LABELS: Record<LeaderboardStepStatus, string> = {
  PENDING: 'Pending',
  PUBLISHED: 'Updated',
  SKIPPED: 'Skipped',
  FAILED: 'Failed',
};

export const SCOPE_LABELS: Record<PublicationScope, string> = {
  ALL: 'Entire exam',
  CATEGORY: 'Selected categories',
};

/** "TAB_SWITCH" → "Tab switch". */
export function flagTypeLabel(type: string): string {
  const words = type.toLowerCase().split('_').filter(Boolean).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// --- Numbers and dates (display only) ---------------------------------------------------------

const COUNT = new Intl.NumberFormat('en-IN');
const DECIMAL = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

export const formatCount = (value: number): string => COUNT.format(value);
export const formatScore = (value: number | null): string =>
  value === null ? '—' : DECIMAL.format(value);
export const formatPercent = (value: number | null): string =>
  value === null ? '—' : `${DECIMAL.format(value)}%`;
export const plural = (value: number, word: string, many = `${word}s`) =>
  `${formatCount(value)} ${value === 1 ? word : many}`;

/** A timestamp in the given zone (with its name), or in the viewer's own zone when none is given. */
export function formatWhen(iso: string | null, timeZone?: string): string {
  if (!iso) return '—';
  try {
    return timeZone
      ? `${formatZonedDateTime(iso, timeZone, 'en-IN')} (${timeZone})`
      : new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

// --- List query in the URL --------------------------------------------------------------------

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;

export const DEFAULT_QUERY: ReviewListQuery = {
  status: null,
  categoryId: null,
  schoolId: null,
  flagged: null,
  severity: null,
  qualificationStatus: null,
  minPercentage: null,
  maxPercentage: null,
  search: '',
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const positiveInt = (value: string | null, fallback: number) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
};

const percentageOf = (value: string | null): number | null => {
  if (value === null || value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 100 ? number : null;
};

const pick = <T extends string>(value: string | null, allowed: readonly T[]): T | null =>
  value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : null;

const idOf = (value: string | null) => (value && UUID.test(value) ? value : null);

/** Reads the list query from the URL; unknown or malformed values fall back to the defaults. */
export function queryFromSearch(params: URLSearchParams): ReviewListQuery {
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  let minPercentage = percentageOf(params.get('minPercentage'));
  let maxPercentage = percentageOf(params.get('maxPercentage'));
  if (minPercentage !== null && maxPercentage !== null && minPercentage > maxPercentage) {
    minPercentage = null;
    maxPercentage = null;
  }
  return {
    status: pick(params.get('status'), REVIEW_STATUSES),
    categoryId: idOf(params.get('categoryId')),
    schoolId: idOf(params.get('schoolId')),
    flagged: pick(params.get('flagged'), ['true', 'false'] as const),
    severity: pick(params.get('severity'), FLAG_SEVERITIES),
    qualificationStatus: pick(params.get('qualificationStatus'), QUALIFICATION_STATUSES),
    minPercentage,
    maxPercentage,
    search: (params.get('search') ?? '').slice(0, 100),
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
  };
}

/** The query as URL parameters; defaults are left out so links stay short. */
export function searchFromQuery(query: ReviewListQuery): URLSearchParams {
  const params = new URLSearchParams();
  const set = (key: string, value: string | number | null) => {
    if (value !== null && value !== '') params.set(key, String(value));
  };
  set('status', query.status);
  set('categoryId', query.categoryId);
  set('schoolId', query.schoolId);
  set('flagged', query.flagged);
  set('severity', query.severity);
  set('qualificationStatus', query.qualificationStatus);
  set('minPercentage', query.minPercentage);
  set('maxPercentage', query.maxPercentage);
  set('search', query.search.trim());
  if (query.page !== 1) set('page', query.page);
  if (query.pageSize !== DEFAULT_PAGE_SIZE) set('pageSize', query.pageSize);
  return params;
}

export function activeFilterCount(query: ReviewListQuery): number {
  return [
    query.status,
    query.categoryId,
    query.schoolId,
    query.flagged,
    query.severity,
    query.qualificationStatus,
    query.minPercentage,
    query.maxPercentage,
    query.search.trim() || null,
  ].filter((value) => value !== null).length;
}

// --- Decision form ----------------------------------------------------------------------------

export const REASON_MIN_LENGTH = 5;
export const REASON_MAX_LENGTH = 500;

export const reasonRequired = (decision: ReviewDecision) => decision !== 'APPROVE';

/** The reason problem, or null (the server repeats the check). */
export function reasonProblem(decision: ReviewDecision, reason: string): string | null {
  const text = reason.trim();
  if (text.length > REASON_MAX_LENGTH) {
    return `Use ${String(REASON_MAX_LENGTH)} characters or fewer.`;
  }
  if (reasonRequired(decision) && text.length < REASON_MIN_LENGTH) {
    return text.length === 0
      ? `A reason is required to ${DECISION_LABELS[decision].toLowerCase()} a result.`
      : `Give a reason of at least ${String(REASON_MIN_LENGTH)} characters.`;
  }
  return null;
}

// --- Schedule form ----------------------------------------------------------------------------

export const MAX_SCHEDULE_DAYS = 90;
const MIN_LEAD_MS = 60_000;

export interface ScheduleValues {
  readonly date: string | null;
  readonly time: string | null;
}

/**
 * The publication instant as ISO with the organization's offset, or the problem with it. The
 * server repeats the check when it receives the request and again when the schedule runs.
 */
export function scheduleInstant(
  values: ScheduleValues,
  timeZone: string,
  now: number = Date.now(),
): { iso: string; problem: null } | { iso: null; problem: string } {
  if (!values.date) return { iso: null, problem: 'Choose the publication date.' };
  if (!values.time) return { iso: null, problem: 'Choose the publication time.' };
  const iso = zonedInputToIso(`${values.date}T${values.time}`, timeZone);
  if (!iso) return { iso: null, problem: 'Enter a valid date and time.' };
  const at = new Date(iso).getTime();
  if (at < now + MIN_LEAD_MS) {
    return { iso: null, problem: 'Choose a time at least one minute from now.' };
  }
  if (at > now + MAX_SCHEDULE_DAYS * 86_400_000) {
    return {
      iso: null,
      problem: `Choose a time within ${String(MAX_SCHEDULE_DAYS)} days from now.`,
    };
  }
  return { iso, problem: null };
}

// --- Failures ---------------------------------------------------------------------------------

export type ReviewAction = 'load' | 'decide' | 'publish' | 'schedule' | 'cancel';

export interface ReviewFailure {
  readonly title: string;
  readonly message: string;
  /** Lines the server sent for the user (the blockers of a refused publication). */
  readonly issues: readonly string[];
  /** What is shown is out of date: the screen reloads it. */
  readonly reload: boolean;
}

const failure = (
  title: string,
  message: string,
  issues: readonly string[] = [],
  reload = false,
): ReviewFailure => ({ title, message, issues, reload });

/** Wording of every failure; only codes the contract defines are mapped. */
export function describeFailure(error: unknown, action: ReviewAction): ReviewFailure {
  const apiError = normalizeApiError(error);
  const issues = apiError.fieldErrors.map((entry) => entry.issue);
  switch (apiError.code) {
    case 'PUBLISH_VALIDATION_FAILED':
      return failure(
        'Results cannot be published yet',
        'Nothing was published. Resolve the blocking reasons, then try again.',
        issues,
        true,
      );
    case 'REVIEW_TRANSITION_NOT_ALLOWED':
      return failure(
        'That decision is no longer possible',
        'The result changed since you opened it. The latest status was loaded.',
        [],
        true,
      );
    case 'RESULT_NOT_EVALUATED':
      return failure(
        'The attempt is not evaluated yet',
        'Decisions can be recorded once evaluation has finished.',
        [],
        true,
      );
    case 'PUBLICATION_ALREADY_SCHEDULED':
      return failure(
        'A publication is already scheduled',
        'Cancel the scheduled publication first, or wait for it to run.',
        [],
        true,
      );
    case 'PUBLICATION_NOT_SCHEDULED':
      return failure(
        'Nothing is scheduled',
        'The scheduled publication already ran or was cancelled. The latest status was loaded.',
        [],
        true,
      );
    default:
      break;
  }
  switch (apiError.kind) {
    case 'unauthorized':
      return failure('Your session has ended', 'Sign in again, then repeat this action.');
    case 'forbidden':
      return failure(
        'Not allowed',
        action === 'load'
          ? 'You do not have permission to review these results.'
          : 'You do not have permission to do this.',
      );
    case 'notFound':
      return failure(
        'Not found',
        'This exam or attempt does not exist or is not part of your organization.',
      );
    case 'conflict':
      return failure(
        'The results changed',
        'Their state no longer allows this. The latest status was loaded: try again.',
        issues,
        true,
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
    case 'rateLimited':
      return failure('Too many requests', 'Wait a moment, then try again.');
    default:
      return failure(
        action === 'load' ? 'We could not load the results' : 'That did not work',
        'Something went wrong on our side. Please try again later.',
      );
  }
}

/**
 * Whether the server refused one form field (`reason`, `publishAt`, `categoryIds`). Its text is
 * not shown: the form shows its own wording for that field.
 */
export function refusedField(error: unknown, field: string): boolean {
  if (!error) return false;
  const apiError = normalizeApiError(error);
  return (
    apiError.kind === 'validation' &&
    apiError.fieldErrors.some((entry) => entry.field.split('.').pop() === field)
  );
}
