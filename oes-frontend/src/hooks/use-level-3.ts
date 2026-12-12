import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  admitCardVerificationService,
  LEVEL_3_QUERY_KEY,
  level3AdminService,
  level3Key,
  level3StudentService,
  STUDENT_LEVEL_3_QUERY_KEY,
} from '@/services/level-3/level-3-service';
import {
  type AdmitCardQuery,
  type AllocationQuery,
  type AutoAllocateInput,
  type GenerateShortlistInput,
  type ManualAllocateInput,
  type ReallocateInput,
  type SaveConfigInput,
  type ShortlistQuery,
  type SlotInput,
  type VenueInput,
} from '@/types/level-3';

/** Level 3 queries and mutations. Pages render their own loading and error states. */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

// ---- Admin --------------------------------------------------------------------------------

export function useShortlistConfig(examId: string) {
  return useQuery({
    queryKey: level3Key(examId, 'config'),
    queryFn: ({ signal }) => level3AdminService.fetchConfig(examId, signal),
    enabled: examId !== '',
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useShortlist(query: ShortlistQuery) {
  return useQuery({
    queryKey: level3Key(query.examId, 'shortlist', query),
    queryFn: ({ signal }) => level3AdminService.fetchShortlist(query, signal),
    enabled: query.examId !== '',
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useVenues(examId: string) {
  return useQuery({
    queryKey: level3Key(examId, 'venues'),
    queryFn: ({ signal }) => level3AdminService.fetchVenues(examId, signal),
    enabled: examId !== '',
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useSlots(examId: string, venueId: string | null) {
  return useQuery({
    queryKey: level3Key(examId, 'slots', venueId),
    queryFn: ({ signal }) => level3AdminService.fetchSlots(venueId ?? '', signal),
    enabled: examId !== '' && venueId !== null,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useAllocations(query: AllocationQuery) {
  return useQuery({
    queryKey: level3Key(query.examId, 'allocations', query),
    queryFn: ({ signal }) => level3AdminService.fetchAllocations(query, signal),
    enabled: query.examId !== '',
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useAllocationHistory(examId: string, allocationId: string | null) {
  return useQuery({
    queryKey: level3Key(examId, 'history', allocationId),
    queryFn: ({ signal }) => level3AdminService.fetchHistory(allocationId ?? '', signal),
    enabled: allocationId !== null,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useAdmitCards(query: AdmitCardQuery) {
  return useQuery({
    queryKey: level3Key(query.examId, 'admit-cards', query),
    queryFn: ({ signal }) => level3AdminService.fetchAdmitCards(query, signal),
    enabled: query.examId !== '',
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/**
 * Every change can alter shortlist counts, capacity, allocations and cards, so the whole exam's
 * Level 3 data is re-read afterwards: what the server now holds is the only truth.
 */
function useLevel3Action<TInput, TResult>(
  examId: string,
  action: (input: TInput) => Promise<TResult>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: action,
    retry: false,
    meta: OWN_ERROR_UI,
    onSettled: () => queryClient.invalidateQueries({ queryKey: [...LEVEL_3_QUERY_KEY, examId] }),
  });
}

export const useSaveConfig = (examId: string) =>
  useLevel3Action(examId, (input: SaveConfigInput) => level3AdminService.saveConfig(input));
export const useGenerateShortlist = (examId: string) =>
  useLevel3Action(examId, (input: GenerateShortlistInput) =>
    level3AdminService.generateShortlist(input),
  );
export const usePublishShortlist = (examId: string) =>
  useLevel3Action(examId, () => level3AdminService.publishShortlist(examId));

export const useCreateVenue = (examId: string) =>
  useLevel3Action(examId, (input: VenueInput) => level3AdminService.createVenue(examId, input));
export const useUpdateVenue = (examId: string) =>
  useLevel3Action(examId, (input: { venueId: string; values: Partial<VenueInput> }) =>
    level3AdminService.updateVenue(input.venueId, input.values),
  );
export const useDeleteVenue = (examId: string) =>
  useLevel3Action(examId, (venueId: string) => level3AdminService.deleteVenue(venueId));

export const useCreateSlot = (examId: string) =>
  useLevel3Action(examId, (input: { venueId: string; values: SlotInput }) =>
    level3AdminService.createSlot(input.venueId, input.values),
  );
export const useUpdateSlot = (examId: string) =>
  useLevel3Action(
    examId,
    (input: { venueId: string; slotId: string; values: Partial<SlotInput> }) =>
      level3AdminService.updateSlot(input.venueId, input.slotId, input.values),
  );
export const useDeleteSlot = (examId: string) =>
  useLevel3Action(examId, (input: { venueId: string; slotId: string }) =>
    level3AdminService.deleteSlot(input.venueId, input.slotId),
  );

export const useAutoAllocate = (examId: string) =>
  useLevel3Action(examId, (input: AutoAllocateInput) => level3AdminService.autoAllocate(input));
export const useAllocate = (examId: string) =>
  useLevel3Action(examId, (input: ManualAllocateInput) => level3AdminService.allocate(input));
export const useReallocate = (examId: string) =>
  useLevel3Action(examId, (input: { allocationId: string; values: ReallocateInput }) =>
    level3AdminService.reallocate(input.allocationId, input.values),
  );
export const useCancelAllocation = (examId: string) =>
  useLevel3Action(examId, (input: { allocationId: string; reason: string }) =>
    level3AdminService.cancelAllocation(input.allocationId, input.reason),
  );

export const useGenerateAdmitCards = (examId: string) =>
  useLevel3Action(examId, (allocationIds: readonly string[]) =>
    level3AdminService.generateAdmitCards(examId, allocationIds),
  );
export const usePublishAdmitCards = (examId: string) =>
  useLevel3Action(examId, () => level3AdminService.publishAdmitCards(examId));

// ---- Student ------------------------------------------------------------------------------

/** The student's Level 3 allocation. The window and card availability change: refetch on focus. */
export function useStudentLevel3(enabled = true) {
  return useQuery({
    queryKey: STUDENT_LEVEL_3_QUERY_KEY,
    queryFn: ({ signal }) => level3StudentService.fetchAllocation(signal),
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useConfirmAttendance() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (allocationId: string) => level3StudentService.confirmAttendance(allocationId),
    retry: false,
    meta: OWN_ERROR_UI,
    onSettled: () => queryClient.invalidateQueries({ queryKey: STUDENT_LEVEL_3_QUERY_KEY }),
  });
}

// ---- Public -------------------------------------------------------------------------------

export function useAdmitCardVerification(token: string) {
  return useQuery({
    queryKey: ['admit-card-verification', token],
    queryFn: ({ signal }) => admitCardVerificationService.verify(token, signal),
    enabled: token !== '',
    staleTime: 0,
    gcTime: 0,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}
