import { http } from '@/services/api/api-client';
import {
  EXAM_EVALUATION_ENDPOINTS as ADMIN,
  STUDENT_EXAM_RESULT_ENDPOINTS as STUDENT,
} from '@/services/endpoints';
import {
  type EvaluationOverview,
  type ReEvaluationInput,
  type ReEvaluationResult,
  type StudentResult,
} from '@/types/exam-evaluation';

import {
  parseOverview,
  parseReEvaluationResult,
  parseStudentResult,
} from './exam-evaluation-parsers';

export const STUDENT_RESULT_QUERY_KEY = ['student', 'exam-result'] as const;
export const studentResultQueryKey = (attemptId: string) =>
  [...STUDENT_RESULT_QUERY_KEY, attemptId] as const;

export const EXAM_EVALUATION_QUERY_KEY = ['exam-evaluation'] as const;
export const evaluationQueryKey = (examId: string) =>
  [...EXAM_EVALUATION_QUERY_KEY, examId] as const;

/** Evaluation calls. Every call throws ApiError; the server alone decides what a student may see. */
export const examEvaluationService = {
  async fetchResult(attemptId: string, signal?: AbortSignal): Promise<StudentResult> {
    return parseStudentResult(await http.get<unknown>(STUDENT.result(attemptId), { signal }));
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
