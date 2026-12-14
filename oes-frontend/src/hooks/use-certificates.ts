import { useCallback, useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError, normalizeApiError } from '@/services/api/api-error';
import {
  ADMIN_CERTIFICATES_QUERY_KEY,
  adminCertificateQueryKey,
  adminCertificatesQueryKey,
  CERTIFICATE_TEMPLATES_QUERY_KEY,
  CERTIFICATE_VERIFICATION_QUERY_KEY,
  certificateService,
  STUDENT_CERTIFICATES_QUERY_KEY,
} from '@/services/certificates/certificate-service';
import {
  type AdminCertificateQuery,
  type DownloadLink,
  type TemplateInput,
  type TemplateStatus,
} from '@/types/certificates';
import { openDownloadLink } from '@/utils/download';

/**
 * Scorecard and certificate queries and mutations. Pages render their own loading, empty and
 * error states, so the global error toast is suppressed.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

export function useStudentCertificates() {
  return useQuery({
    queryKey: STUDENT_CERTIFICATES_QUERY_KEY,
    queryFn: ({ signal }) => certificateService.studentCertificates(signal),
    staleTime: 0,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** Public verification; a 404 is the "not found" answer, so client errors are not retried. */
export function useCertificateVerification(certificateNumber: string) {
  return useQuery({
    queryKey: [...CERTIFICATE_VERIFICATION_QUERY_KEY, certificateNumber],
    queryFn: ({ signal }) => certificateService.verify(certificateNumber, signal),
    enabled: certificateNumber !== '',
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useCertificateTemplates(includeHistory: boolean) {
  return useQuery({
    queryKey: [...CERTIFICATE_TEMPLATES_QUERY_KEY, { includeHistory }],
    queryFn: ({ signal }) => certificateService.templates({ includeHistory }, signal),
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

function useTemplateAction<TInput, TResult>(action: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: action,
    retry: false,
    meta: OWN_ERROR_UI,
    // The list is read again: what the server now holds is the only truth.
    onSettled: () => queryClient.invalidateQueries({ queryKey: CERTIFICATE_TEMPLATES_QUERY_KEY }),
  });
}

export function useSaveTemplate() {
  return useTemplateAction(
    (input: {
      templateId: string | null;
      templateVersion: number;
      status: TemplateStatus;
      values: TemplateInput;
    }) =>
      input.templateId === null
        ? certificateService.createTemplate({ ...input.values, status: input.status })
        : certificateService.updateTemplate(input.templateId, {
            ...input.values,
            templateVersion: input.templateVersion,
          }),
  );
}

export function useTemplateStatus() {
  return useTemplateAction((input: { templateId: string; status: TemplateStatus }) =>
    certificateService.setTemplateStatus(input.templateId, input.status),
  );
}

export function useAdminCertificates(query: AdminCertificateQuery) {
  return useQuery({
    queryKey: adminCertificatesQueryKey(query),
    queryFn: ({ signal }) => certificateService.adminCertificates(query, signal),
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useAdminCertificate(certificateId: string) {
  return useQuery({
    queryKey: adminCertificateQueryKey(certificateId),
    queryFn: ({ signal }) => certificateService.adminCertificate(certificateId, signal),
    enabled: certificateId !== '',
    staleTime: 0,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

function useCertificateAction<TInput, TResult>(action: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: action,
    retry: false,
    meta: OWN_ERROR_UI,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ADMIN_CERTIFICATES_QUERY_KEY }),
  });
}

export function useRegenerateCertificate() {
  return useCertificateAction((input: { certificateId: string; reason: string }) =>
    certificateService.regenerate(input.certificateId, input.reason),
  );
}

export function useRevokeCertificate() {
  return useCertificateAction((input: { certificateId: string; reason: string }) =>
    certificateService.revoke(input.certificateId, input.reason),
  );
}

/**
 * Downloads through a short-lived signed link: every click asks the server for a fresh link (so
 * an expired one is never used), repeated clicks while one runs are ignored, and the error is
 * kept for the page to show.
 */
export function useSignedDownload<TArgs extends unknown[]>(
  requestLink: (...args: TArgs) => Promise<DownloadLink>,
  onDone?: (link: DownloadLink) => void,
) {
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const busy = useRef(false);

  const download = useCallback(
    async (key: string, ...args: TArgs) => {
      if (busy.current) return;
      busy.current = true;
      setPendingKey(key);
      setError(null);
      try {
        const link = await requestLink(...args);
        openDownloadLink(link.downloadUrl);
        onDone?.(link);
      } catch (failure: unknown) {
        setError(normalizeApiError(failure));
      } finally {
        busy.current = false;
        setPendingKey(null);
      }
    },
    [requestLink, onDone],
  );

  return {
    download,
    pendingKey,
    error,
    clearError: useCallback(() => setError(null), []),
  };
}
