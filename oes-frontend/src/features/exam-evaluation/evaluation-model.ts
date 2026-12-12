import { normalizeApiError } from '@/services/api/api-error';
import {
  type EvaluationOverview,
  RE_EVALUATION_QUESTION_LIMIT,
  RE_EVALUATION_REASON_MAX,
  RE_EVALUATION_REASON_MIN,
  type ReEvaluationInput,
  type ReEvaluationScope,
} from '@/types/exam-evaluation';

/** Pure logic of the admin evaluation screen (no React, no network). */

export type EvaluationAction = 'load' | 'retry' | 'rankings' | 'publish' | 're-evaluate';

export interface EvaluationFailure {
  readonly title: string;
  readonly message: string;
  /** Extra lines from the server (the blockers of a refused publication). */
  readonly issues: readonly string[];
  /** The screen should read the evaluation again: what it shows is out of date. */
  readonly reload: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Wording of every failure; backend text is never shown, only the codes the contract defines. */
export function describeEvaluationFailure(
  error: unknown,
  action: EvaluationAction,
): EvaluationFailure {
  const failure = normalizeApiError(error);
  const issues = failure.fieldErrors.map((entry) => entry.issue);
  switch (failure.code) {
    case 'RESULTS_NOT_READY':
      return {
        title: 'The results are not ready to publish',
        message:
          'Something still has to finish first. Nothing was published. The latest status is shown below.',
        issues,
        reload: true,
      };
    case 'ANSWER_KEY_VERSION_CONFLICT':
      return {
        title: 'The answer key version has changed',
        message:
          'Another change moved the answer key version on. The current version was loaded: check it and try again.',
        issues: [],
        reload: true,
      };
    case 'RE_EVALUATION_IN_PROGRESS':
      return {
        title: 'A re-evaluation is already running',
        message:
          'Wait for the current re-evaluation to finish before starting another one. Nothing was changed.',
        issues: [],
        reload: true,
      };
    default:
      break;
  }
  switch (failure.kind) {
    case 'unauthorized':
      return {
        title: 'Your session has ended',
        message: 'Sign in again, then repeat this action.',
        issues: [],
        reload: false,
      };
    case 'forbidden':
      return {
        title: 'Not allowed',
        message: 'You do not have permission to do this.',
        issues: [],
        reload: false,
      };
    case 'notFound':
      return {
        title: 'Exam not found',
        message: 'This exam does not exist or is not part of your organization.',
        issues: [],
        reload: false,
      };
    case 'conflict':
      return {
        title: 'The evaluation changed',
        message: 'Its state no longer allows this. The latest status was loaded: try again.',
        issues,
        reload: true,
      };
    case 'validation':
      return {
        title: 'Check the entries',
        message: 'The server did not accept the values. Review them and try again.',
        issues,
        reload: false,
      };
    case 'network':
    case 'timeout':
      return {
        title: 'No connection',
        message: 'We could not reach the server. Check your connection and try again.',
        issues: [],
        reload: false,
      };
    default:
      return {
        title: action === 'load' ? "We couldn't load the evaluation" : 'That did not work',
        message: 'Something went wrong on our side. Please try again later.',
        issues: [],
        reload: false,
      };
  }
}

// ---- Re-evaluation form ------------------------------------------------------------------

export interface ReEvaluationValues {
  readonly answerKeyVersion: string;
  readonly reason: string;
  readonly scope: ReEvaluationScope;
  readonly questionIds: string;
}

export type ReEvaluationErrors = Partial<Record<keyof ReEvaluationValues, string>>;

/** The next answer key version: the server only accepts the current one plus one. */
export function nextKeyVersion(overview: Pick<EvaluationOverview, 'answerKeyVersion'>): number {
  return overview.answerKeyVersion + 1;
}

export function initialReEvaluation(expectedVersion: number): ReEvaluationValues {
  return {
    answerKeyVersion: String(expectedVersion),
    reason: '',
    scope: 'ALL_ATTEMPTS',
    questionIds: '',
  };
}

/** Ids pasted one per line, or separated by commas or spaces. Duplicates are dropped. */
export function splitQuestionIds(text: string): string[] {
  const seen = new Set<string>();
  for (const part of text.split(/[\s,;]+/)) {
    const id = part.trim();
    if (id !== '') seen.add(id);
  }
  return [...seen];
}

export function validateReEvaluation(
  values: ReEvaluationValues,
  expectedVersion: number,
): ReEvaluationErrors {
  const errors: { -readonly [K in keyof ReEvaluationErrors]: string } = {};
  const version = values.answerKeyVersion.trim();
  if (version === '') errors.answerKeyVersion = 'Enter the new answer key version.';
  else if (!/^\d+$/.test(version) || Number(version) < 1) {
    errors.answerKeyVersion = 'Enter a whole number of 1 or more.';
  } else if (Number(version) !== expectedVersion) {
    errors.answerKeyVersion = `The next answer key version is ${String(expectedVersion)}.`;
  }

  const reason = values.reason.trim();
  if (reason.length < RE_EVALUATION_REASON_MIN) {
    errors.reason = `Explain why in at least ${String(RE_EVALUATION_REASON_MIN)} characters.`;
  } else if (reason.length > RE_EVALUATION_REASON_MAX) {
    errors.reason = `Use ${String(RE_EVALUATION_REASON_MAX)} characters or fewer.`;
  }

  if (values.scope === 'AFFECTED_QUESTIONS') {
    const ids = splitQuestionIds(values.questionIds);
    if (ids.length === 0) errors.questionIds = 'Enter at least one question id.';
    else if (ids.length > RE_EVALUATION_QUESTION_LIMIT) {
      errors.questionIds = `Enter at most ${String(RE_EVALUATION_QUESTION_LIMIT)} question ids.`;
    } else {
      const bad = ids.find((id) => !UUID.test(id));
      if (bad) errors.questionIds = `"${bad}" is not a valid question id.`;
    }
  }
  return errors;
}

export function toReEvaluationInput(values: ReEvaluationValues): ReEvaluationInput {
  return {
    answerKeyVersion: Number(values.answerKeyVersion.trim()),
    reason: values.reason.trim(),
    scope: values.scope,
    ...(values.scope === 'AFFECTED_QUESTIONS'
      ? { questionIds: splitQuestionIds(values.questionIds) }
      : {}),
  };
}

// ---- Display -----------------------------------------------------------------------------

/** How long the oldest job has been waiting: "45 s", "12 min", "1 h 5 min". */
export function formatAge(seconds: number | null): string {
  if (seconds === null) return 'Nothing waiting';
  if (seconds < 60) return `${String(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(rest)} min`;
}

export function formatDuration(milliseconds: number | null): string {
  if (milliseconds === null) return 'Not measured yet';
  if (milliseconds < 1000) return `${String(Math.round(milliseconds))} ms`;
  return `${(milliseconds / 1000).toFixed(1)} s`;
}

/** A job waiting longer than this means the workers are behind (the backend logs it too). */
export const QUEUE_LAG_WARNING_SECONDS = 600;

export type QueueHealth = 'OK' | 'BEHIND' | 'FAILED';

export function queueHealth(overview: Pick<EvaluationOverview, 'queue'>): QueueHealth {
  if (overview.queue.failed > 0) return 'FAILED';
  const age = overview.queue.oldestQueuedAgeSeconds;
  return age !== null && age > QUEUE_LAG_WARNING_SECONDS ? 'BEHIND' : 'OK';
}

/**
 * Publication is offered only when the server says it is ready and no blocker is listed: the
 * button is a convenience, the server repeats the check.
 */
export function canPublish(overview: EvaluationOverview): boolean {
  return overview.readyToPublish && overview.blockers.length === 0;
}

export function jobsInFlight(overview: EvaluationOverview): number {
  const { queued, processing, retrying } = overview.evaluation;
  return queued + processing + retrying;
}
