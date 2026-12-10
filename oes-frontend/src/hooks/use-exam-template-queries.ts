import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  EXAM_TEMPLATE_QUERY_KEYS,
  examTemplateService,
} from '@/services/exam-templates/exam-template-service';
import {
  type ExamTemplate,
  type ExamTemplateListQuery,
  type TemplateConfiguration,
} from '@/types/exam-templates';

/**
 * Exam template queries (oes-backend docs/exam-templates-api.md). The screens render their own
 * loading, empty and error states, so the global error toast is suppressed. Expired sessions are
 * still handled globally by the auth interceptor.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const OPTIONS_STALE_MS = 5 * 60_000;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

/** `enabled` is false while the endpoint is not agreed, so nothing is requested. */
export function useExamTemplateOptions(enabled = true) {
  return useQuery({
    queryKey: EXAM_TEMPLATE_QUERY_KEYS.options(),
    queryFn: ({ signal }) => examTemplateService.fetchOptions(signal),
    enabled,
    staleTime: OPTIONS_STALE_MS,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** Published versions an exam of this category and level may follow. Idle until both are known. */
export function useUsableTemplateVersions(
  categoryId: string | null,
  examLevelId: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: EXAM_TEMPLATE_QUERY_KEYS.usable(categoryId ?? '', examLevelId ?? ''),
    queryFn: ({ signal }) =>
      examTemplateService.fetchUsableVersions(categoryId ?? '', examLevelId ?? '', signal),
    enabled: enabled && categoryId !== null && examLevelId !== null,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useExamTemplates(query: ExamTemplateListQuery, enabled = true) {
  return useQuery({
    queryKey: EXAM_TEMPLATE_QUERY_KEYS.list(query),
    queryFn: ({ signal }) => examTemplateService.fetchTemplates(query, signal),
    enabled,
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** One version of a template; `version` null reads the latest. Idle without an id. */
export function useExamTemplate(id: string, version: number | null, enabled = true) {
  return useQuery({
    queryKey: EXAM_TEMPLATE_QUERY_KEYS.detail(id, version),
    queryFn: ({ signal }) => examTemplateService.fetchTemplate(id, version, signal),
    enabled: enabled && id !== '',
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/**
 * After a change the response IS the latest version: store it, and mark the lists and the
 * other versions of the template stale. Nothing is derived locally.
 */
function useStoreLatest() {
  const queryClient = useQueryClient();
  return (template: ExamTemplate) => {
    queryClient.setQueryData(EXAM_TEMPLATE_QUERY_KEYS.detail(template.id, null), template);
    void queryClient.invalidateQueries({ queryKey: EXAM_TEMPLATE_QUERY_KEYS.lists() });
    void queryClient.invalidateQueries({
      queryKey: EXAM_TEMPLATE_QUERY_KEYS.details(template.id),
      predicate: (query) => query.queryKey.at(-1) !== 'latest',
    });
  };
}

/** Mutations are never retried automatically: a repeat could create or publish twice. */
const MUTATION = { retry: false, meta: OWN_ERROR_UI } as const;

export function useCreateExamTemplate() {
  const storeLatest = useStoreLatest();
  return useMutation({
    ...MUTATION,
    mutationFn: (input: TemplateConfiguration) => examTemplateService.createTemplate(input),
    onSuccess: storeLatest,
  });
}

export function useUpdateExamTemplate(id: string) {
  const storeLatest = useStoreLatest();
  return useMutation({
    ...MUTATION,
    mutationFn: (request: { input: TemplateConfiguration; expectedUpdatedAt: string }) =>
      examTemplateService.updateTemplate(id, request.input, request.expectedUpdatedAt),
    onSuccess: storeLatest,
  });
}

export function useValidateExamTemplate(id: string) {
  const storeLatest = useStoreLatest();
  return useMutation({
    ...MUTATION,
    mutationFn: (expectedUpdatedAt: string) =>
      examTemplateService.validateTemplate(id, expectedUpdatedAt),
    onSuccess: storeLatest,
  });
}

export function usePublishExamTemplate(id: string) {
  const storeLatest = useStoreLatest();
  return useMutation({
    ...MUTATION,
    mutationFn: (expectedUpdatedAt: string) =>
      examTemplateService.publishTemplate(id, expectedUpdatedAt),
    onSuccess: storeLatest,
  });
}

export function useCreateExamTemplateVersion() {
  const storeLatest = useStoreLatest();
  return useMutation({
    ...MUTATION,
    mutationFn: (id: string) => examTemplateService.createVersion(id),
    onSuccess: storeLatest,
  });
}

/** Re-reads a template from the server, e.g. after a conflict or a refused publication. */
export function useReloadExamTemplate() {
  const queryClient = useQueryClient();
  return (id: string) =>
    queryClient.invalidateQueries({ queryKey: EXAM_TEMPLATE_QUERY_KEYS.details(id) });
}
