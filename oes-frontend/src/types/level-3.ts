/** Level 3 (in-person) types, mirroring oes-backend docs/level3-api.md. */

export interface PageInfo {
  readonly page: number;
  readonly pageSize: number;
  readonly totalItems: number;
  readonly totalPages: number;
}

// ---- Shortlist ----------------------------------------------------------------------------

export interface CategoryCutoff {
  readonly categoryId: string;
  readonly minimumScore: number | null;
  readonly maximumRank: number | null;
}

export interface ShortlistCriteria {
  readonly minimumScore: number | null;
  readonly maximumRank: number | null;
  readonly categoryCutoffs: readonly CategoryCutoff[];
}

export interface ShortlistConfig {
  readonly examId: string;
  readonly examName: string;
  readonly level2ExamId: string | null;
  readonly level2ExamName: string | null;
  readonly level2ResultsPublished: boolean;
  readonly criteria: ShortlistCriteria;
  readonly criteriaVersion: number;
  readonly attendanceOpensAt: string | null;
  readonly attendanceClosesAt: string | null;
  readonly admitCardsPublishedAt: string | null;
  readonly shortlistPublishedAt: string | null;
}

export interface ShortlistSummary {
  readonly level2Candidates: number;
  readonly qualified: number;
  readonly shortlisted: number;
  readonly notShortlisted: number;
  readonly pending: number;
}

export const QUALIFICATION_STATUSES = ['QUALIFIED', 'NOT_QUALIFIED'] as const;
export type QualificationStatus = (typeof QUALIFICATION_STATUSES)[number];
export const SHORTLIST_STATUSES = ['SHORTLISTED', 'NOT_SHORTLISTED'] as const;
export type ShortlistStatus = (typeof SHORTLIST_STATUSES)[number];

export interface ShortlistItem {
  readonly id: string;
  readonly studentId: string;
  readonly studentName: string;
  readonly applicationNumber: string | null;
  readonly schoolName: string | null;
  readonly city: string | null;
  readonly level2Score: number | null;
  readonly level2Rank: number | null;
  readonly level2Percentile: number | null;
  readonly qualificationStatus: QualificationStatus;
  readonly shortlistStatus: ShortlistStatus | null;
  readonly criteriaVersion: number | null;
  readonly rollNumber: string | null;
}

export interface ShortlistPage {
  readonly summary: ShortlistSummary;
  readonly items: readonly ShortlistItem[];
  readonly page: PageInfo;
}

export interface ShortlistQuery {
  readonly examId: string;
  readonly search: string;
  readonly city: string;
  readonly status: ShortlistStatus | null;
  readonly qualification: QualificationStatus | null;
  readonly page: number;
  readonly pageSize: number;
}

export interface SaveConfigInput {
  readonly examId: string;
  readonly level2ExamId: string;
  readonly criteria: ShortlistCriteria;
  readonly attendanceOpensAt: string | null;
  readonly attendanceClosesAt: string | null;
}

export interface GenerateShortlistInput {
  readonly level3ExamId: string;
  readonly level2ExamId: string;
  readonly criteria: ShortlistCriteria;
}

export interface GenerateShortlistResult {
  readonly totalCandidates: number;
  readonly qualified: number;
  readonly shortlisted: number;
  readonly notShortlisted: number;
  readonly blockedByAllocation: number;
  readonly criteriaVersion: number;
  readonly unchanged: boolean;
}

export interface PublishResult {
  readonly notified: number;
  readonly publishedAt: string | null;
}

// ---- Venues and slots ---------------------------------------------------------------------

export const ACTIVE_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type ActiveStatus = (typeof ACTIVE_STATUSES)[number];

export interface Venue {
  readonly id: string;
  readonly examId: string;
  readonly name: string;
  readonly address: string;
  readonly city: string;
  readonly state: string;
  readonly pincode: string;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly capacity: number;
  readonly contactPerson: string | null;
  readonly contactNumber: string | null;
  readonly contactEmail: string | null;
  readonly status: ActiveStatus;
  readonly allocatedCount: number;
  readonly availableCapacity: number;
  readonly slotCount: number;
  readonly updatedAt: string | null;
}

export interface VenueInput {
  readonly name: string;
  readonly address: string;
  readonly city: string;
  readonly state: string;
  readonly pincode: string;
  readonly capacity: number;
  readonly contactPerson: string | null;
  readonly contactNumber: string | null;
  readonly contactEmail: string | null;
  readonly status?: ActiveStatus;
  readonly expectedUpdatedAt?: string | null;
}

export interface Slot {
  readonly id: string;
  readonly venueId: string;
  /** `YYYY-MM-DD`. */
  readonly examDate: string;
  /** `HH:mm`. */
  readonly reportingTime: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly capacity: number;
  readonly status: ActiveStatus;
  readonly allocatedCount: number;
  readonly availableCapacity: number;
}

export interface SlotInput {
  readonly examDate: string;
  readonly reportingTime: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly capacity: number;
  readonly status?: ActiveStatus;
}

// ---- Allocations --------------------------------------------------------------------------

export const ALLOCATION_STRATEGIES = ['LOCATION', 'SCHOOL', 'CAPACITY', 'BALANCED'] as const;
export type AllocationStrategy = (typeof ALLOCATION_STRATEGIES)[number];

export const ATTENDANCE_STATUSES = ['PENDING', 'CONFIRMED'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const ADMIT_CARD_STATUSES = ['GENERATED', 'PUBLISHED', 'SUPERSEDED', 'CANCELLED'] as const;
export type AdmitCardStatus = (typeof ADMIT_CARD_STATUSES)[number];

export interface Allocation {
  readonly id: string;
  readonly studentId: string;
  readonly studentName: string;
  readonly schoolName: string | null;
  readonly city: string | null;
  readonly rollNumber: string;
  readonly venueId: string;
  readonly venueName: string;
  readonly examDate: string;
  readonly slotId: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly reportingTime: string | null;
  readonly attendanceStatus: AttendanceStatus;
  readonly confirmedAt: string | null;
  readonly admitCardStatus: AdmitCardStatus | null;
  readonly allocationStatus: 'ACTIVE' | 'CANCELLED';
}

export interface AllocationSummary {
  readonly allocated: number;
  readonly unallocated: number;
  readonly confirmed: number;
}

export interface AllocationPage {
  readonly items: readonly Allocation[];
  readonly summary: AllocationSummary;
  readonly page: PageInfo;
}

export interface AllocationQuery {
  readonly examId: string;
  readonly venueId: string | null;
  readonly slotId: string | null;
  readonly search: string;
  readonly attendanceStatus: AttendanceStatus | null;
  readonly admitCardStatus: AdmitCardStatus | null;
  readonly page: number;
  readonly pageSize: number;
}

export interface AutoAllocateInput {
  readonly examId: string;
  readonly allocationStrategy: AllocationStrategy;
  readonly studentIds: readonly string[];
  readonly venueIds: readonly string[];
}

export interface AutoAllocateResult {
  readonly allocated: number;
  readonly pendingAllocation: number;
  readonly failed: number;
  readonly failures: readonly { studentId: string; reason: string }[];
}

export interface ManualAllocateInput {
  readonly examId: string;
  readonly studentId: string;
  readonly venueId: string;
  readonly slotId: string;
}

export interface ReallocateInput {
  readonly venueId: string;
  readonly slotId: string;
  readonly reason: string;
}

export interface AllocationHistoryEntry {
  readonly previousVenue: string | null;
  readonly previousSlot: string | null;
  readonly newVenue: string | null;
  readonly newSlot: string | null;
  readonly reason: string | null;
  readonly changedBy: string | null;
  readonly changedAt: string;
}

export const REASON_MIN = 3;
export const REASON_MAX = 500;

// ---- Admit cards --------------------------------------------------------------------------

export interface AdminAdmitCard {
  readonly id: string;
  readonly allocationId: string | null;
  readonly admitCardNumber: string;
  readonly studentName: string;
  readonly rollNumber: string | null;
  readonly status: AdmitCardStatus;
  readonly documentVersion: number;
  readonly generatedAt: string | null;
  readonly publishedAt: string | null;
}

export interface AdmitCardPage {
  readonly items: readonly AdminAdmitCard[];
  readonly page: PageInfo;
}

export interface AdmitCardQuery {
  readonly examId: string;
  readonly status: AdmitCardStatus | null;
  readonly search: string;
  readonly page: number;
  readonly pageSize: number;
}

export interface GenerateAdmitCardsResult {
  readonly generated: number;
  readonly alreadyExisting: number;
  readonly skipped: readonly { allocationId: string; reason: string }[];
}

export interface PublishAdmitCardsResult {
  readonly published: number;
  readonly notified: number;
  readonly publishedAt: string | null;
}

export const BULK_DOWNLOAD_MAX = 200;

// ---- Student ------------------------------------------------------------------------------

export const NOT_ELIGIBLE_REASONS = [
  'LEVEL_2_NOT_QUALIFIED',
  'NOT_SHORTLISTED',
  'SHORTLIST_NOT_PUBLISHED',
  'OTHER',
] as const;
export type Level3NotEligibleReason = (typeof NOT_ELIGIBLE_REASONS)[number];

export interface StudentAllocation {
  readonly allocationId: string;
  readonly examId: string | null;
  readonly examName: string | null;
  readonly venueName: string;
  readonly address: string;
  readonly city: string | null;
  readonly state: string | null;
  readonly pincode: string | null;
  readonly examDate: string;
  readonly reportingTime: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly rollNumber: string;
}

export interface StudentLevel3 {
  readonly eligible: boolean;
  readonly shortlisted: boolean;
  readonly reason: Level3NotEligibleReason | null;
  readonly allocation: StudentAllocation | null;
  readonly attendanceStatus: AttendanceStatus | null;
  readonly confirmation: {
    readonly opensAt: string | null;
    readonly closesAt: string | null;
    readonly open: boolean;
  } | null;
  readonly admitCardAvailable: boolean;
}

export interface AttendanceConfirmation {
  readonly confirmed: boolean;
  readonly confirmedAt: string | null;
}

// ---- Public verification ------------------------------------------------------------------

export const VERIFY_STATUSES = [
  'VALID',
  'CANCELLED',
  'SUPERSEDED',
  'NOT_PUBLISHED',
  'EXPIRED',
  'INVALID',
] as const;
export type VerifyStatus = (typeof VERIFY_STATUSES)[number];

export interface AdmitCardVerification {
  readonly valid: boolean;
  readonly status: VerifyStatus;
  readonly studentName: string | null;
  readonly rollNumber: string | null;
  readonly examDate: string | null;
  readonly venue: string | null;
  readonly slot: string | null;
}
