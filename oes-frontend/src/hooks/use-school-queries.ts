import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { SCHOOL_QUERY_KEYS, schoolService } from '@/services/schools/school-service';
import {
  type AcceptInvitationRequest,
  type CreateSchoolAdminRequest,
  type CreateSchoolRequest,
  type School,
  type SchoolListQuery,
  type UpdateSchoolRequest,
} from '@/types/schools';

/**
 * School management queries and mutations (oes-backend ADR 0008). Pages render their own error
 * and retry UI, so the global error toast is suppressed everywhere here.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
/** Reference lists change with deployments, not during a session. */
const OPTIONS_STALE_MS = 30 * 60 * 1000;

export function useSchoolOptions() {
  return useQuery({
    queryKey: SCHOOL_QUERY_KEYS.options(),
    queryFn: ({ signal }) => schoolService.fetchOptions(signal),
    staleTime: OPTIONS_STALE_MS,
    meta: OWN_ERROR_UI,
  });
}

/** Keeps the previous page on screen (marked as updating) while the next one loads. */
export function useSchools(query: SchoolListQuery) {
  return useQuery({
    queryKey: SCHOOL_QUERY_KEYS.list(query),
    queryFn: ({ signal }) => schoolService.fetchSchools(query, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

export function useSchool(id: string) {
  return useQuery({
    queryKey: SCHOOL_QUERY_KEYS.detail(id),
    queryFn: ({ signal }) => schoolService.fetchSchool(id, signal),
    meta: OWN_ERROR_UI,
  });
}

export function useSchoolAdmins(id: string, enabled = true) {
  return useQuery({
    queryKey: SCHOOL_QUERY_KEYS.admins(id),
    queryFn: ({ signal }) => schoolService.fetchAdmins(id, signal),
    enabled,
    meta: OWN_ERROR_UI,
  });
}

/** The logo as a Blob (fetched with the session cookie); `null` id = no logo. */
export function useSchoolLogo(schoolId: string, logoId: string | null) {
  return useQuery({
    queryKey: SCHOOL_QUERY_KEYS.logo(schoolId, logoId ?? 'none'),
    queryFn: ({ signal }) => schoolService.fetchLogo(schoolId, signal),
    enabled: logoId !== null,
    staleTime: Infinity,
    meta: OWN_ERROR_UI,
  });
}

function useStoreSchool() {
  const queryClient = useQueryClient();
  return (school: School) => {
    queryClient.setQueryData(SCHOOL_QUERY_KEYS.detail(school.id), school);
    void queryClient.invalidateQueries({ queryKey: SCHOOL_QUERY_KEYS.lists() });
  };
}

export function useCreateSchool() {
  const store = useStoreSchool();
  return useMutation({
    mutationFn: (request: CreateSchoolRequest) => schoolService.createSchool(request),
    onSuccess: store,
    meta: OWN_ERROR_UI,
  });
}

export function useUpdateSchool(id: string) {
  const store = useStoreSchool();
  return useMutation({
    mutationFn: (request: UpdateSchoolRequest) => schoolService.updateSchool(id, request),
    onSuccess: store,
    meta: OWN_ERROR_UI,
  });
}

/** Deactivate or activate; the cached school is replaced with the backend's result. */
export function useSetSchoolStatus() {
  const store = useStoreSchool();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: 'deactivate' | 'activate' }) => {
      if (action === 'deactivate') {
        const result = await schoolService.deactivateSchool(id);
        return { school: result.school, sessionsRevoked: result.schoolAdminSessionsRevoked };
      }
      const result = await schoolService.activateSchool(id);
      return { school: result.school, sessionsRevoked: 0 };
    },
    onSuccess: ({ school }) => {
      store(school);
      void queryClient.invalidateQueries({ queryKey: SCHOOL_QUERY_KEYS.admins(school.id) });
    },
    meta: OWN_ERROR_UI,
  });
}

export function useUploadSchoolLogo() {
  return useMutation({
    mutationFn: ({ file, onProgress }: { file: File; onProgress?: (percent: number) => void }) =>
      schoolService.uploadLogo(file, onProgress),
    meta: OWN_ERROR_UI,
  });
}

export function useCreateSchoolAdmin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ schoolId, request }: { schoolId: string; request: CreateSchoolAdminRequest }) =>
      schoolService.createAdmin(schoolId, request),
    onSuccess: (_result, { schoolId }) => {
      void queryClient.invalidateQueries({ queryKey: SCHOOL_QUERY_KEYS.admins(schoolId) });
    },
    meta: OWN_ERROR_UI,
  });
}

export function useResendInvitation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ schoolId, userId }: { schoolId: string; userId: string }) =>
      schoolService.resendInvitation(schoolId, userId),
    onSuccess: (_admin, { schoolId }) => {
      void queryClient.invalidateQueries({ queryKey: SCHOOL_QUERY_KEYS.admins(schoolId) });
    },
    meta: OWN_ERROR_UI,
  });
}

export function useAcceptInvitation() {
  return useMutation({
    mutationFn: (request: AcceptInvitationRequest) => schoolService.acceptInvitation(request),
    meta: OWN_ERROR_UI,
  });
}
