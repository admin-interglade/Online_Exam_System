import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  SCHOOL_ADMIN_QUERY_KEYS,
  schoolAdminService,
} from '@/services/school-admins/school-admin-service';
import { SCHOOL_QUERY_KEYS } from '@/services/schools/school-service';
import {
  type SchoolAdminAccount,
  type SchoolAdminInput,
  type SchoolAdminListQuery,
} from '@/types/school-admins';

/**
 * School Admin management queries and mutations (oes-backend ADR 0009). Pages render their own
 * error UI, so the global toast is suppressed. Every successful change refreshes the account,
 * its history, the lists, and the School Admins shown on school pages.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;

export function useSchoolAdmins(query: SchoolAdminListQuery) {
  return useQuery({
    queryKey: SCHOOL_ADMIN_QUERY_KEYS.list(query),
    queryFn: ({ signal }) => schoolAdminService.fetchAccounts(query, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

export function useSchoolAdmin(id: string) {
  return useQuery({
    queryKey: SCHOOL_ADMIN_QUERY_KEYS.detail(id),
    queryFn: ({ signal }) => schoolAdminService.fetchAccount(id, signal),
    meta: OWN_ERROR_UI,
  });
}

export function useSchoolAdminHistory(id: string) {
  return useQuery({
    queryKey: SCHOOL_ADMIN_QUERY_KEYS.history(id),
    queryFn: ({ signal }) => schoolAdminService.fetchHistory(id, signal),
    meta: OWN_ERROR_UI,
  });
}

/** All schools (any status) for the school filter and picker. */
export function useSchoolChoices() {
  return useQuery({
    queryKey: SCHOOL_ADMIN_QUERY_KEYS.schoolChoices(),
    queryFn: ({ signal }) => schoolAdminService.fetchSchoolChoices(signal),
    staleTime: 5 * 60 * 1000,
    meta: OWN_ERROR_UI,
  });
}

function useRefreshAccount() {
  const queryClient = useQueryClient();
  return (account: SchoolAdminAccount) => {
    queryClient.setQueryData(SCHOOL_ADMIN_QUERY_KEYS.detail(account.id), account);
    void queryClient.invalidateQueries({ queryKey: SCHOOL_ADMIN_QUERY_KEYS.lists() });
    void queryClient.invalidateQueries({ queryKey: SCHOOL_ADMIN_QUERY_KEYS.history(account.id) });
    void queryClient.invalidateQueries({ queryKey: [...SCHOOL_QUERY_KEYS.all, 'admins'] });
  };
}

export function useCreateSchoolAdminAccount() {
  const refresh = useRefreshAccount();
  return useMutation({
    mutationFn: (input: SchoolAdminInput) => schoolAdminService.createAccount(input),
    onSuccess: ({ account }) => {
      refresh(account);
    },
    meta: OWN_ERROR_UI,
  });
}

export function useUpdateSchoolAdminAccount(id: string) {
  const refresh = useRefreshAccount();
  return useMutation({
    mutationFn: (input: Partial<SchoolAdminInput>) => schoolAdminService.updateAccount(id, input),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

export type SchoolAdminCommand = 'deactivate' | 'reactivate' | 'reset' | 'invite';

/** One mutation for the account actions, so a screen can block repeats while one runs. */
export function useSchoolAdminCommand() {
  const refresh = useRefreshAccount();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, command }: { id: string; command: SchoolAdminCommand }) => {
      switch (command) {
        case 'deactivate':
          return { kind: 'status' as const, result: await schoolAdminService.deactivate(id) };
        case 'reactivate':
          return { kind: 'status' as const, result: await schoolAdminService.reactivate(id) };
        case 'reset':
          return {
            kind: 'reset' as const,
            result: await schoolAdminService.triggerPasswordReset(id),
          };
        default:
          return { kind: 'invite' as const, result: await schoolAdminService.resendInvitation(id) };
      }
    },
    onSuccess: (outcome, { id }) => {
      if (outcome.kind === 'status') refresh(outcome.result.account);
      else if (outcome.kind === 'invite') refresh(outcome.result);
      else void queryClient.invalidateQueries({ queryKey: SCHOOL_ADMIN_QUERY_KEYS.history(id) });
    },
    meta: OWN_ERROR_UI,
  });
}
