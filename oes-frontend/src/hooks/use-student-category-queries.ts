import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  STUDENT_CATEGORIES_QUERY_KEY,
  studentCategoryService,
} from '@/services/student-categories/student-category-service';
import {
  type CategoryListQuery,
  type CreateCategoryInput,
  type UpdateCategoryInput,
} from '@/types/student-categories';

/*
 * Student category management. The screens render their own loading, empty and error states, so
 * the global error toast is suppressed. Writes are never retried, and every write marks all
 * category lists stale so the backend's values are shown.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

export function useStudentCategories(query: CategoryListQuery, enabled = true) {
  return useQuery({
    queryKey: [...STUDENT_CATEGORIES_QUERY_KEY, 'list', query],
    queryFn: ({ signal }) => studentCategoryService.list(query, signal),
    enabled,
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

function useCategoryMutation<TVariables>(
  mutationFn: (variables: TVariables) => ReturnType<typeof studentCategoryService.get>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    retry: false,
    meta: OWN_ERROR_UI,
    onSettled: () => queryClient.invalidateQueries({ queryKey: STUDENT_CATEGORIES_QUERY_KEY }),
  });
}

export function useCreateStudentCategory() {
  return useCategoryMutation((input: CreateCategoryInput) => studentCategoryService.create(input));
}

export function useUpdateStudentCategory() {
  return useCategoryMutation((request: { id: string; input: UpdateCategoryInput }) =>
    studentCategoryService.update(request.id, request.input),
  );
}

export function useSetStudentCategoryActive() {
  return useCategoryMutation(
    (request: { id: string; active: boolean; expectedUpdatedAt: string }) =>
      studentCategoryService.setActive(request.id, request.active, request.expectedUpdatedAt),
  );
}
