import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import {
  EXAM_EVALUATION_ENDPOINTS as ADMIN,
  STUDENT_EXAM_RESULT_ENDPOINTS as STUDENT,
  STUDENT_LEVEL_ENDPOINTS,
} from '@/services/endpoints';
import {
  type EvaluationOverview,
  type ReattemptEligibility,
  type ReEvaluationInput,
  type ReEvaluationResult,
  type ResultFile,
  type SectionAnalysis,
  type StudentResult,
} from '@/types/exam-evaluation';

import {
  parseOverview,
  parseReattemptEligibility,
  parseReEvaluationResult,
  parseResultSections,
  parseStudentResult,
} from './exam-evaluation-parsers';

export const STUDENT_RESULT_QUERY_KEY = ['student', 'exam-result'] as const;
export const studentResultQueryKey = (attemptId: string) =>
  [...STUDENT_RESULT_QUERY_KEY, attemptId] as const;

export const REATTEMPT_ELIGIBILITY_QUERY_KEY = ['student', 'level-1', 'reattempt'] as const;

/** `result-<attempt>.pdf`; the server's Content-Disposition is not readable cross-origin. */
export function resultFileName(attemptId: string): string {
  return `result-${attemptId.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`;
}

export const EXAM_EVALUATION_QUERY_KEY = ['exam-evaluation'] as const;
export const evaluationQueryKey = (examId: string) =>
  [...EXAM_EVALUATION_QUERY_KEY, examId] as const;

/** Evaluation calls. Every call throws ApiError; the server alone decides what a student may see. */
export const examEvaluationService = {
  /** The published result; an unpublished one throws ApiError code RESULT_NOT_PUBLISHED. */
  async fetchResult(attemptId: string, signal?: AbortSignal): Promise<StudentResult> {
    return parseStudentResult(await http.get<unknown>(STUDENT.result(attemptId), { signal }));
  },

  /** The section analysis alone, for a backend that lazy-loads it. */
  async fetchSections(
    attemptId: string,
    signal?: AbortSignal,
  ): Promise<readonly SectionAnalysis[]> {
    return parseResultSections(await http.get<unknown>(STUDENT.sections(attemptId), { signal }));
  },

  /** The official result PDF, as a Blob (never a stored URL). */
  async downloadResult(attemptId: string): Promise<ResultFile> {
    const blob = await http.get<Blob>(STUDENT.download(attemptId), {
      responseType: 'blob',
      headers: { Accept: 'application/pdf' },
    });
    if (!(blob instanceof Blob) || (blob.type !== '' && !blob.type.includes('pdf'))) {
      throw new ApiError('unknown', { cause: 'Result download was not a PDF' });
    }
    const pdf = blob.type === '' ? new Blob([blob], { type: 'application/pdf' }) : blob;
    return { blob: pdf, fileName: resultFileName(attemptId) };
  },

  async fetchReattemptEligibility(signal?: AbortSignal): Promise<ReattemptEligibility> {
    return parseReattemptEligibility(
      await http.get<unknown>(STUDENT_LEVEL_ENDPOINTS.level1Reattempt, { signal }),
    );
  },

  async fetchOverview(examId: string, signal?: AbortSignal): Promise<EvaluationOverview> {
    return parseOverview(await http.get<unknown>(ADMIN.overview(examId), { signal }));
  },

  /** The page reads the overview again afterwards: the answer is never trusted as the new state. */
  async retryFailed(examId: string): Promise<void> {
    await http.post<unknown>(ADMIN.retryFailed(examId), {});
  },

  async runRankings(examId: string): Promise<void> {
    await http.post<unknown>(ADMIN.rankings(examId), {});
  },

  async publish(examId: string): Promise<void> {
    await http.post<unknown>(ADMIN.publish(examId), { confirm: true });
  },

  async reEvaluate(examId: string, input: ReEvaluationInput): Promise<ReEvaluationResult> {
    return parseReEvaluationResult(
      await http.post<unknown>(ADMIN.reEvaluate(examId), {
        answerKeyVersion: input.answerKeyVersion,
        reason: input.reason,
        scope: input.scope,
        ...(input.scope === 'AFFECTED_QUESTIONS' ? { questionIds: input.questionIds ?? [] } : {}),
      }),
    );
  },
};
