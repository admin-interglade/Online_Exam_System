import { http } from '@/services/api/api-client';
import {
  LEVEL_3_ADMIN_ENDPOINTS as ADMIN,
  LEVEL_3_PUBLIC_ENDPOINTS,
  LEVEL_3_STUDENT_ENDPOINTS as STUDENT,
} from '@/services/endpoints';
import {
  type AdmitCardPage,
  type AdmitCardQuery,
  type AdmitCardVerification,
  type Allocation,
  type AllocationHistoryEntry,
  type AllocationPage,
  type AllocationQuery,
  type AttendanceConfirmation,
  type AutoAllocateInput,
  type AutoAllocateResult,
  type GenerateAdmitCardsResult,
  type GenerateShortlistInput,
  type GenerateShortlistResult,
  type ManualAllocateInput,
  type PublishAdmitCardsResult,
  type PublishResult,
  type ReallocateInput,
  type SaveConfigInput,
  type ShortlistConfig,
  type ShortlistPage,
  type ShortlistQuery,
  type Slot,
  type SlotInput,
  type StudentLevel3,
  type Venue,
  type VenueInput,
} from '@/types/level-3';

import {
  parseAdmitCardPage,
  parseAllocation,
  parseAllocationPage,
  parseAttendanceConfirmation,
  parseAutoAllocateResult,
  parseGenerateCardsResult,
  parseGenerateResult,
  parseHistory,
  parsePublishCardsResult,
  parsePublishResult,
  parseShortlistConfig,
  parseShortlistPage,
  parseSlot,
  parseSlots,
  parseStudentLevel3,
  parseVenue,
  parseVenues,
  parseVerification,
} from './level-3-parsers';

export const LEVEL_3_QUERY_KEY = ['level-3'] as const;
export const level3Key = (examId: string, ...parts: unknown[]) =>
  [...LEVEL_3_QUERY_KEY, examId, ...parts] as const;
export const STUDENT_LEVEL_3_QUERY_KEY = ['student', 'level-3'] as const;

function withValues(values: Record<string, string | number | null>): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && String(value).trim() !== '') params[key] = String(value).trim();
  }
  return params;
}

export const shortlistParams = (query: ShortlistQuery) =>
  withValues({
    examId: query.examId,
    search: query.search,
    city: query.city,
    status: query.status,
    qualification: query.qualification,
    page: query.page,
    pageSize: query.pageSize,
  });

export const allocationParams = (query: AllocationQuery) =>
  withValues({
    examId: query.examId,
    venueId: query.venueId,
    slotId: query.slotId,
    search: query.search,
    attendanceStatus: query.attendanceStatus,
    admitCardStatus: query.admitCardStatus,
    page: query.page,
    pageSize: query.pageSize,
  });

export const admitCardParams = (query: AdmitCardQuery) =>
  withValues({
    examId: query.examId,
    status: query.status,
    search: query.search,
    page: query.page,
    pageSize: query.pageSize,
  });

const criteriaBody = (criteria: GenerateShortlistInput['criteria']) => ({
  ...(criteria.minimumScore !== null ? { minimumScore: criteria.minimumScore } : {}),
  ...(criteria.maximumRank !== null ? { maximumRank: criteria.maximumRank } : {}),
  ...(criteria.categoryCutoffs.length > 0 ? { categoryCutoffs: criteria.categoryCutoffs } : {}),
});

/** Admin side. Every call throws ApiError; lists are re-read after a change. */
export const level3AdminService = {
  async fetchConfig(examId: string, signal?: AbortSignal): Promise<ShortlistConfig> {
    return parseShortlistConfig(
      await http.get<unknown>(ADMIN.shortlistConfig, { signal, params: { examId } }),
    );
  },

  async saveConfig(input: SaveConfigInput): Promise<ShortlistConfig> {
    const window = {
      ...(input.attendanceOpensAt ? { opensAt: input.attendanceOpensAt } : {}),
      ...(input.attendanceClosesAt ? { closesAt: input.attendanceClosesAt } : {}),
    };
    return parseShortlistConfig(
      await http.put<unknown>(ADMIN.shortlistConfig, {
        examId: input.examId,
        level2ExamId: input.level2ExamId,
        criteria: criteriaBody(input.criteria),
        attendanceConfirmation: window,
      }),
    );
  },

  async fetchShortlist(query: ShortlistQuery, signal?: AbortSignal): Promise<ShortlistPage> {
    return parseShortlistPage(
      await http.get<unknown>(ADMIN.shortlist, { signal, params: shortlistParams(query) }),
    );
  },

  async generateShortlist(input: GenerateShortlistInput): Promise<GenerateShortlistResult> {
    return parseGenerateResult(
      await http.post<unknown>(ADMIN.generateShortlist, {
        level3ExamId: input.level3ExamId,
        level2ExamId: input.level2ExamId,
        criteria: criteriaBody(input.criteria),
      }),
    );
  },

  async publishShortlist(examId: string): Promise<PublishResult> {
    return parsePublishResult(await http.post<unknown>(ADMIN.publishShortlist, { examId }));
  },

  async fetchVenues(examId: string, signal?: AbortSignal): Promise<Venue[]> {
    return parseVenues(await http.get<unknown>(ADMIN.venues, { signal, params: { examId } }));
  },
  async createVenue(examId: string, input: VenueInput): Promise<Venue> {
    return parseVenue(await http.post<unknown>(ADMIN.venues, { examId, ...input }));
  },
  async updateVenue(venueId: string, input: Partial<VenueInput>): Promise<Venue> {
    return parseVenue(await http.put<unknown>(ADMIN.venue(venueId), input));
  },
  async deleteVenue(venueId: string): Promise<void> {
    await http.delete<unknown>(ADMIN.venue(venueId));
  },

  async fetchSlots(venueId: string, signal?: AbortSignal): Promise<Slot[]> {
    return parseSlots(await http.get<unknown>(ADMIN.slots(venueId), { signal }));
  },
  async createSlot(venueId: string, input: SlotInput): Promise<Slot> {
    return parseSlot(await http.post<unknown>(ADMIN.slots(venueId), input));
  },
  async updateSlot(venueId: string, slotId: string, input: Partial<SlotInput>): Promise<Slot> {
    return parseSlot(await http.put<unknown>(ADMIN.slot(venueId, slotId), input));
  },
  async deleteSlot(venueId: string, slotId: string): Promise<void> {
    await http.delete<unknown>(ADMIN.slot(venueId, slotId));
  },

  async fetchAllocations(query: AllocationQuery, signal?: AbortSignal): Promise<AllocationPage> {
    return parseAllocationPage(
      await http.get<unknown>(ADMIN.allocations, { signal, params: allocationParams(query) }),
    );
  },
  async autoAllocate(input: AutoAllocateInput): Promise<AutoAllocateResult> {
    return parseAutoAllocateResult(
      await http.post<unknown>(ADMIN.autoAllocate, {
        examId: input.examId,
        allocationStrategy: input.allocationStrategy,
        studentIds: input.studentIds,
        venueIds: input.venueIds,
      }),
    );
  },
  async allocate(input: ManualAllocateInput): Promise<Allocation> {
    return parseAllocation(await http.post<unknown>(ADMIN.allocations, input));
  },
  async reallocate(allocationId: string, input: ReallocateInput): Promise<Allocation> {
    return parseAllocation(await http.put<unknown>(ADMIN.allocation(allocationId), input));
  },
  async cancelAllocation(allocationId: string, reason: string): Promise<void> {
    await http.delete<unknown>(ADMIN.allocation(allocationId), { data: { reason } });
  },
  async fetchHistory(
    allocationId: string,
    signal?: AbortSignal,
  ): Promise<AllocationHistoryEntry[]> {
    return parseHistory(await http.get<unknown>(ADMIN.allocationHistory(allocationId), { signal }));
  },

  async fetchAdmitCards(query: AdmitCardQuery, signal?: AbortSignal): Promise<AdmitCardPage> {
    return parseAdmitCardPage(
      await http.get<unknown>(ADMIN.admitCards, { signal, params: admitCardParams(query) }),
    );
  },
  async generateAdmitCards(
    examId: string,
    allocationIds: readonly string[],
  ): Promise<GenerateAdmitCardsResult> {
    return parseGenerateCardsResult(
      await http.post<unknown>(ADMIN.generateAdmitCards, { examId, allocationIds }),
    );
  },
  async publishAdmitCards(examId: string): Promise<PublishAdmitCardsResult> {
    return parsePublishCardsResult(await http.post<unknown>(ADMIN.publishAdmitCards, { examId }));
  },
  async downloadAdmitCard(admitCardId: string): Promise<Blob> {
    return http.get<Blob>(ADMIN.admitCard(admitCardId), { responseType: 'blob' });
  },
  async bulkDownload(examId: string, allocationIds: readonly string[]): Promise<Blob> {
    return http.post<Blob>(ADMIN.bulkDownload, { examId, allocationIds }, { responseType: 'blob' });
  },
};

/** Student side. The student is the session. */
export const level3StudentService = {
  async fetchAllocation(signal?: AbortSignal): Promise<StudentLevel3> {
    return parseStudentLevel3(await http.get<unknown>(STUDENT.allocation, { signal }));
  },
  async confirmAttendance(allocationId: string): Promise<AttendanceConfirmation> {
    return parseAttendanceConfirmation(
      await http.post<unknown>(STUDENT.confirmAttendance, { allocationId, confirmed: true }),
    );
  },
  async downloadAdmitCard(): Promise<Blob> {
    return http.get<Blob>(STUDENT.admitCard, { responseType: 'blob' });
  },
};

/** Public: venue staff scanning the QR code. No session. */
export const admitCardVerificationService = {
  async verify(token: string, signal?: AbortSignal): Promise<AdmitCardVerification> {
    return parseVerification(
      await http.get<unknown>(LEVEL_3_PUBLIC_ENDPOINTS.verify(token), { signal }),
    );
  },
};
