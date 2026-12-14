import { http } from '@/services/api/api-client';
import { isApiError } from '@/services/api/api-error';
import { STUDENT_EXAM_RUNNER_ENDPOINTS as ENDPOINTS } from '@/services/endpoints';
import {
  type AttemptData,
  type AttemptStatusData,
  type DeviceInfo,
  type NavigateResult,
  type ProctorBatchResult,
  type ProctorEventInput,
  type ProctorEventResult,
  type ResumeResult,
  type ReviewResult,
  type RunnerAnswer,
  type SaveAnswerResult,
  type SubmissionReceipt,
  type SubmissionSummary,
  type SubmitResult,
  type SyncAnswerInput,
  type SyncResult,
} from '@/types/exam-runner';

import {
  parseAttempt,
  parseNavigate,
  parseProctorBatch,
  parseProctorRecorded,
  parseResume,
  parseReview,
  parseSaveAnswer,
  parseStatus,
  parseSubmissionReceipt,
  parseSubmissionSummary,
  parseSubmit,
  parseSync,
} from './exam-runner-parsers';
import { examSessionId, sessionOptions } from './exam-session';
import { forgetSubmitKey, submitIdempotencyKey } from './submit-key';

export const EXAM_ATTEMPT_QUERY_KEY = ['student', 'exam-attempt'] as const;
export const examAttemptQueryKey = (attemptId: string) =>
  [...EXAM_ATTEMPT_QUERY_KEY, attemptId] as const;
export const examResumeQueryKey = (attemptId: string) =>
  [...EXAM_ATTEMPT_QUERY_KEY, attemptId, 'resume'] as const;

/**
 * Exam runner calls. Every call throws ApiError and carries this tab's exam session id
 * (`X-Exam-Session-Id`), so the server can tell two windows apart. Writes are never retried by
 * the client layer (the answer queue decides when to retry); the server is the only authority on
 * time, access, versions and statuses.
 */
export const examRunnerService = {
  async fetchAttempt(attemptId: string, signal?: AbortSignal): Promise<AttemptData> {
    return parseAttempt(
      await http.get<unknown>(ENDPOINTS.questions(attemptId), {
        signal,
        ...sessionOptions(attemptId),
      }),
    );
  },

  async fetchStatus(attemptId: string, signal?: AbortSignal): Promise<AttemptStatusData> {
    return parseStatus(
      await http.get<unknown>(ENDPOINTS.status(attemptId), {
        signal,
        ...sessionOptions(attemptId),
      }),
    );
  },

  /** Starts, continues or resumes this tab's session. The only way to take a session over. */
  async resume(attemptId: string, signal?: AbortSignal): Promise<ResumeResult> {
    return parseResume(
      await http.post<unknown>(
        ENDPOINTS.resume(attemptId),
        { sessionId: examSessionId(attemptId), reason: 'AUTO' },
        { signal, ...sessionOptions(attemptId) },
      ),
    );
  },

  async navigate(attemptId: string, questionId: string): Promise<NavigateResult> {
    return parseNavigate(
      await http.post<unknown>(
        ENDPOINTS.navigate(attemptId),
        { questionId },
        sessionOptions(attemptId),
      ),
    );
  },

  /**
   * `answer: null` clears the saved answer. `clientVersion` is the browser's edit counter for the
   * question: the server refuses a version it has already passed (STALE_ANSWER_VERSION).
   */
  async saveAnswer(
    attemptId: string,
    questionId: string,
    answer: RunnerAnswer | null,
    clientVersion?: number,
  ): Promise<SaveAnswerResult> {
    return parseSaveAnswer(
      await http.put<unknown>(
        ENDPOINTS.answer(attemptId, questionId),
        {
          answer,
          ...(clientVersion === undefined ? {} : { clientAnswerVersion: clientVersion }),
          clientTimestamp: new Date().toISOString(),
        },
        sessionOptions(attemptId),
      ),
    );
  },

  /** Sends queued answers in one request; each is judged on its own. */
  async syncAnswers(attemptId: string, answers: readonly SyncAnswerInput[]): Promise<SyncResult> {
    return parseSync(
      await http.post<unknown>(
        ENDPOINTS.syncAnswers(attemptId),
        { answers },
        sessionOptions(attemptId),
      ),
    );
  },

  async setReview(
    attemptId: string,
    questionId: string,
    markedForReview: boolean,
  ): Promise<ReviewResult> {
    return parseReview(
      await http.patch<unknown>(
        ENDPOINTS.review(attemptId, questionId),
        { markedForReview },
        sessionOptions(attemptId),
      ),
    );
  },

  async recordProctorEvent(
    attemptId: string,
    event: ProctorEventInput,
  ): Promise<ProctorEventResult> {
    return parseProctorRecorded(
      await http.post<unknown>(
        ENDPOINTS.proctorEvents(attemptId),
        event,
        sessionOptions(attemptId),
      ),
    );
  },

  /** Up to 50 events at once; each is stored once however often the batch is resent. */
  async recordProctorEvents(
    attemptId: string,
    events: readonly ProctorEventInput[],
    device: DeviceInfo,
  ): Promise<ProctorBatchResult> {
    return parseProctorBatch(
      await http.post<unknown>(
        ENDPOINTS.proctorEventBatch(attemptId),
        { events, device },
        sessionOptions(attemptId),
      ),
    );
  },

  /** What the server counted from the saved answers (never from the browser). */
  async fetchSubmissionSummary(
    attemptId: string,
    signal?: AbortSignal,
  ): Promise<SubmissionSummary> {
    return parseSubmissionSummary(
      await http.get<unknown>(ENDPOINTS.submissionSummary(attemptId), {
        signal,
        ...sessionOptions(attemptId),
      }),
    );
  },

  async fetchSubmissionReceipt(
    attemptId: string,
    signal?: AbortSignal,
  ): Promise<SubmissionReceipt> {
    return parseSubmissionReceipt(
      await http.get<unknown>(ENDPOINTS.submissionReceipt(attemptId), {
        signal,
        ...sessionOptions(attemptId),
      }),
    );
  },

  /**
   * Finishes the attempt. One idempotency key per submit action: it is kept while the server has
   * not answered (a lost response, a retry, a refresh) and forgotten once it has, so a retry can
   * only ever return the same submission.
   */
  async submit(attemptId: string, submissionType: 'MANUAL' | 'AUTO'): Promise<SubmitResult> {
    const idempotencyKey = submitIdempotencyKey(attemptId);
    try {
      const result = parseSubmit(
        await http.post<unknown>(
          ENDPOINTS.submit(attemptId),
          { submissionType, idempotencyKey },
          sessionOptions(attemptId),
        ),
      );
      forgetSubmitKey(attemptId);
      return result;
    } catch (error) {
      // A definite refusal (not "try again later") ends this action; anything else may have
      // reached the server, so the key stays for the retry.
      if (isApiError(error) && error.isClientError && error.status !== 429) {
        forgetSubmitKey(attemptId);
      }
      throw error;
    }
  },
};
