import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  QUESTION_BANK_QUERY_KEYS,
  questionBankService,
} from '@/services/question-bank/question-bank-service';
import {
  type QuestionBankQuery,
  type QuestionDetail,
  type QuestionUpdate,
  type ReviewRequest,
} from '@/types/question-bank';

/**
 * Question bank review queries (oes-backend docs/question-bank-api.md). The screens render their
 * own loading, empty and error states, so the global error toast is suppressed.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const OPTIONS_STALE_MS = 5 * 60_000;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;
/** Mutations are never retried automatically: the caller decides after seeing the outcome. */
const MUTATION = { retry: false, meta: OWN_ERROR_UI } as const;

export function useQuestionBankOptions(enabled = true) {
  return useQuery({
    queryKey: QUESTION_BANK_QUERY_KEYS.options(),
    queryFn: ({ signal }) => questionBankService.fetchOptions(signal),
    enabled,
    staleTime: OPTIONS_STALE_MS,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useQuestionBank(query: QuestionBankQuery, enabled = true) {
  return useQuery({
    queryKey: QUESTION_BANK_QUERY_KEYS.list(query),
    queryFn: ({ signal }) => questionBankService.fetchQuestions(query, signal),
    enabled,
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useQuestion(id: string, enabled = true) {
  return useQuery({
    queryKey: QUESTION_BANK_QUERY_KEYS.detail(id),
    queryFn: ({ signal }) => questionBankService.fetchQuestion(id, signal),
    enabled: enabled && id !== '',
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/**
 * How many questions are waiting for review that a template section of this category and level
 * could use (level-less questions count, like the exam runner). Used next to template shortfalls.
 * Idle until category and level are known.
 */
export function usePendingQuestionCount(
  filter: {
    categoryId: string | null;
    examLevelId: string | null;
    topics: readonly string[];
    difficulty: QuestionBankQuery['difficulty'];
  },
  enabled = true,
) {
  const query: QuestionBankQuery = {
    q: '',
    reviewStatus: 'PENDING_REVIEW',
    categoryId: filter.categoryId,
    examLevelId: null,
    usableAtLevelId: filter.examLevelId,
    difficulty: filter.difficulty,
    topic: filter.topics.length > 0 ? filter.topics.join(',') : null,
    importId: null,
    page: 1,
    pageSize: 1,
  };
  return useQuery({
    queryKey: QUESTION_BANK_QUERY_KEYS.list(query),
    queryFn: ({ signal }) => questionBankService.fetchQuestions(query, signal),
    enabled: enabled && filter.categoryId !== null && filter.examLevelId !== null,
    select: (page) => page.page.totalItems,
    retry: false,
    meta: OWN_ERROR_UI,
  });
}

/** After a change, lists, counts and options are stale; a returned detail is stored as is. */
function useRefresh() {
  const queryClient = useQueryClient();
  return (detail?: QuestionDetail) => {
    if (detail) queryClient.setQueryData(QUESTION_BANK_QUERY_KEYS.detail(detail.id), detail);
    void queryClient.invalidateQueries({ queryKey: QUESTION_BANK_QUERY_KEYS.lists() });
    void queryClient.invalidateQueries({ queryKey: QUESTION_BANK_QUERY_KEYS.options() });
  };
}

export function useReviewQuestions() {
  const refresh = useRefresh();
  const queryClient = useQueryClient();
  return useMutation({
    ...MUTATION,
    mutationFn: (request: ReviewRequest) => questionBankService.review(request),
    onSuccess: (outcome) => {
      refresh();
      for (const result of outcome.results) {
        void queryClient.invalidateQueries({
          queryKey: QUESTION_BANK_QUERY_KEYS.detail(result.questionId),
        });
      }
    },
  });
}

export function useUpdateQuestion(id: string) {
  const refresh = useRefresh();
  return useMutation({
    ...MUTATION,
    mutationFn: (update: QuestionUpdate) => questionBankService.updateQuestion(id, update),
    onSuccess: (detail) => {
      refresh(detail);
    },
  });
}
