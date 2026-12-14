import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  ShapeError,
  text,
  type UnknownRecord,
} from '@/services/api/response-narrowing';
import {
  ACTIVE_STATUSES,
  type AdminAdmitCard,
  ADMIT_CARD_STATUSES,
  type AdmitCardPage,
  type AdmitCardVerification,
  type Allocation,
  type AllocationHistoryEntry,
  type AllocationPage,
  ATTENDANCE_STATUSES,
  type AttendanceConfirmation,
  type AutoAllocateResult,
  type CategoryCutoff,
  type GenerateAdmitCardsResult,
  type GenerateShortlistResult,
  type Level3NotEligibleReason,
  NOT_ELIGIBLE_REASONS,
  type PageInfo,
  type PublishAdmitCardsResult,
  type PublishResult,
  QUALIFICATION_STATUSES,
  SHORTLIST_STATUSES,
  type ShortlistConfig,
  type ShortlistCriteria,
  type ShortlistItem,
  type ShortlistPage,
  type Slot,
  type StudentAllocation,
  type StudentLevel3,
  type Venue,
  VERIFY_STATUSES,
} from '@/types/level-3';

/*
 * Strict readers for the Level 3 responses (docs/level3-api.md). A missing id, status or
 * count is a broken response and becomes an ApiError. Lists carry their pagination inside
 * `data`, as the backend sends it.
 */

/** A finite number (scores and percentiles may have decimals). */
function num(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

const optNum = (value: unknown): number | null =>
  value === null || value === undefined ? null : num(value);
const optCount = (value: unknown): number | null =>
  value === null || value === undefined ? null : count(value);

/** A time of day as `HH:mm` (a trailing `:ss` is dropped). */
function clock(value: unknown): string {
  const raw = text(value);
  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(raw)) throw new ShapeError();
  return raw.slice(0, 5);
}

function day(value: unknown): string {
  const raw = text(value);
  if (!/^\d{4}-\d{2}-\d{2}/.test(raw)) throw new ShapeError();
  return raw.slice(0, 10);
}

function pageInfo(data: UnknownRecord): PageInfo {
  return pageMeta(data.pagination ?? data.page);
}

// ---- Shortlist ----------------------------------------------------------------------------

function readCutoff(value: unknown): CategoryCutoff {
  const raw = record(value);
  return {
    categoryId: text(raw.categoryId),
    minimumScore: optNum(raw.minimumScore),
    maximumRank: optCount(raw.maximumRank),
  };
}

function readCriteria(value: unknown): ShortlistCriteria {
  const raw = value === null || value === undefined ? {} : record(value);
  return {
    minimumScore: optNum(raw.minimumScore),
    maximumRank: optCount(raw.maximumRank),
    categoryCutoffs: list(raw.categoryCutoffs ?? []).map(readCutoff),
  };
}

export function parseShortlistConfig(payload: unknown): ShortlistConfig {
  return parseEnvelope(payload, 'shortlist configuration', (data) => {
    const raw = record(data);
    const confirmation =
      raw.attendanceConfirmation === null || raw.attendanceConfirmation === undefined
        ? {}
        : record(raw.attendanceConfirmation);
    return {
      examId: text(raw.examId),
      examName: text(raw.examName),
      level2ExamId: nullableText(raw.level2ExamId),
      level2ExamName: nullableText(raw.level2ExamName),
      level2ResultsPublished: raw.level2ResultsPublished === true,
      criteria: readCriteria(raw.criteria),
      criteriaVersion: count(raw.criteriaVersion ?? 0),
      attendanceOpensAt: nullableText(confirmation.opensAt),
      attendanceClosesAt: nullableText(confirmation.closesAt),
      admitCardsPublishedAt: nullableText(raw.admitCardsPublishedAt),
      shortlistPublishedAt: nullableText(raw.shortlistPublishedAt),
    };
  });
}

function readShortlistItem(value: unknown): ShortlistItem {
  const raw = record(value);
  const allocation =
    raw.allocation === null || raw.allocation === undefined ? null : record(raw.allocation);
  return {
    id: text(raw.id),
    studentId: text(raw.studentId),
    studentName: text(raw.studentName),
    applicationNumber: nullableText(raw.applicationNumber),
    schoolName: nullableText(raw.schoolName),
    city: nullableText(raw.city),
    level2Score: optNum(raw.level2Score),
    level2Rank: optCount(raw.level2Rank),
    level2Percentile: optNum(raw.level2Percentile),
    qualificationStatus: oneOf(raw.qualificationStatus, QUALIFICATION_STATUSES),
    shortlistStatus:
      raw.shortlistStatus === null || raw.shortlistStatus === undefined
        ? null
        : oneOf(raw.shortlistStatus, SHORTLIST_STATUSES),
    criteriaVersion: optCount(raw.criteriaVersion),
    rollNumber: allocation ? nullableText(allocation.rollNumber) : null,
  };
}

export function parseShortlistPage(payload: unknown): ShortlistPage {
  return parseEnvelope(payload, 'shortlist', (data) => {
    const raw = record(data);
    const summary = record(raw.summary);
    return {
      summary: {
        level2Candidates: count(summary.level2Candidates),
        qualified: count(summary.qualified),
        shortlisted: count(summary.shortlisted),
        notShortlisted: count(summary.notShortlisted),
        pending: count(summary.pending ?? 0),
      },
      items: list(raw.items).map(readShortlistItem),
      page: pageInfo(raw),
    };
  });
}

export function parseGenerateResult(payload: unknown): GenerateShortlistResult {
  return parseEnvelope(payload, 'shortlist generation', (data) => {
    const raw = record(data);
    return {
      totalCandidates: count(raw.totalCandidates),
      qualified: count(raw.qualified ?? raw.totalCandidates),
      shortlisted: count(raw.shortlisted),
      notShortlisted: count(raw.notShortlisted),
      blockedByAllocation: count(raw.blockedByAllocation ?? 0),
      criteriaVersion: count(raw.criteriaVersion ?? 0),
      unchanged: raw.unchanged === true,
    };
  });
}

export function parsePublishResult(payload: unknown): PublishResult {
  return parseEnvelope(payload, 'publication', (data) => {
    const raw = record(data);
    return { notified: count(raw.notified ?? 0), publishedAt: nullableText(raw.publishedAt) };
  });
}

// ---- Venues and slots ---------------------------------------------------------------------

function readVenue(value: unknown): Venue {
  const raw = record(value);
  return {
    id: text(raw.id),
    examId: text(raw.examId),
    name: text(raw.name),
    address: text(raw.address),
    city: text(raw.city),
    state: text(raw.state),
    pincode: text(raw.pincode),
    latitude: optNum(raw.latitude),
    longitude: optNum(raw.longitude),
    capacity: count(raw.capacity),
    contactPerson: nullableText(raw.contactPerson),
    contactNumber: nullableText(raw.contactNumber),
    contactEmail: nullableText(raw.contactEmail),
    status: oneOf(raw.status, ACTIVE_STATUSES),
    allocatedCount: count(raw.allocatedCount ?? 0),
    availableCapacity: count(raw.availableCapacity ?? raw.capacity),
    slotCount: count(raw.slotCount ?? 0),
    updatedAt: nullableText(raw.updatedAt),
  };
}

export const parseVenue = (payload: unknown): Venue => parseEnvelope(payload, 'venue', readVenue);

export function parseVenues(payload: unknown): Venue[] {
  return parseEnvelope(payload, 'venues', (data) => {
    const raw = Array.isArray(data) ? data : record(data).items;
    return list(raw).map(readVenue);
  });
}

function readSlot(value: unknown): Slot {
  const raw = record(value);
  return {
    id: text(raw.id),
    venueId: text(raw.venueId),
    examDate: day(raw.examDate),
    reportingTime: clock(raw.reportingTime),
    startTime: clock(raw.startTime),
    endTime: clock(raw.endTime),
    capacity: count(raw.capacity),
    status: oneOf(raw.status, ACTIVE_STATUSES),
    allocatedCount: count(raw.allocatedCount ?? 0),
    availableCapacity: count(raw.availableCapacity ?? raw.capacity),
  };
}

export const parseSlot = (payload: unknown): Slot => parseEnvelope(payload, 'slot', readSlot);

export function parseSlots(payload: unknown): Slot[] {
  return parseEnvelope(payload, 'slots', (data) => {
    const raw = Array.isArray(data) ? data : record(data).items;
    return list(raw).map(readSlot);
  });
}

// ---- Allocations --------------------------------------------------------------------------

function readAllocation(value: unknown): Allocation {
  const raw = record(value);
  return {
    id: text(raw.id),
    studentId: text(raw.studentId),
    studentName: text(raw.studentName),
    schoolName: nullableText(raw.schoolName),
    city: nullableText(raw.city),
    rollNumber: text(raw.rollNumber),
    venueId: text(raw.venueId),
    venueName: text(raw.venueName),
    examDate: day(raw.examDate),
    slotId: text(raw.slotId),
    startTime: clock(raw.startTime),
    endTime: clock(raw.endTime),
    reportingTime:
      raw.reportingTime === null || raw.reportingTime === undefined
        ? null
        : clock(raw.reportingTime),
    attendanceStatus: oneOf(raw.attendanceStatus, ATTENDANCE_STATUSES),
    confirmedAt: nullableText(raw.confirmedAt),
    admitCardStatus:
      raw.admitCardStatus === null || raw.admitCardStatus === undefined
        ? null
        : oneOf(raw.admitCardStatus, ADMIT_CARD_STATUSES),
    allocationStatus:
      raw.allocationStatus === undefined
        ? 'ACTIVE'
        : oneOf(raw.allocationStatus, ['ACTIVE', 'CANCELLED'] as const),
  };
}

export const parseAllocation = (payload: unknown): Allocation =>
  parseEnvelope(payload, 'allocation', readAllocation);

export function parseAllocationPage(payload: unknown): AllocationPage {
  return parseEnvelope(payload, 'allocations', (data) => {
    const raw = record(data);
    const summary = raw.summary === undefined ? {} : record(raw.summary);
    return {
      items: list(raw.items).map(readAllocation),
      summary: {
        allocated: count(summary.allocated ?? 0),
        unallocated: count(summary.unallocated ?? 0),
        confirmed: count(summary.confirmed ?? 0),
      },
      page: pageInfo(raw),
    };
  });
}

export function parseAutoAllocateResult(payload: unknown): AutoAllocateResult {
  return parseEnvelope(payload, 'allocation run', (data) => {
    const raw = record(data);
    return {
      allocated: count(raw.allocated),
      pendingAllocation: count(raw.pendingAllocation ?? 0),
      failed: count(raw.failed ?? 0),
      failures: list(raw.failures ?? []).map((entry) => {
        const failure = record(entry);
        return { studentId: text(failure.studentId), reason: text(failure.reason) };
      }),
    };
  });
}

export function parseHistory(payload: unknown): AllocationHistoryEntry[] {
  return parseEnvelope(payload, 'allocation history', (data) => {
    const raw = Array.isArray(data) ? data : record(data).items;
    return list(raw).map((entry) => {
      const item = record(entry);
      return {
        previousVenue: nullableText(item.previousVenue),
        previousSlot: nullableText(item.previousSlot),
        newVenue: nullableText(item.newVenue),
        newSlot: nullableText(item.newSlot),
        reason: nullableText(item.reason),
        changedBy: nullableText(item.changedBy),
        changedAt: text(item.changedAt),
      };
    });
  });
}

// ---- Admit cards --------------------------------------------------------------------------

function readAdminCard(value: unknown): AdminAdmitCard {
  const raw = record(value);
  return {
    id: text(raw.id),
    allocationId: nullableText(raw.allocationId),
    admitCardNumber: text(raw.admitCardNumber),
    studentName: text(raw.studentName),
    rollNumber: nullableText(raw.rollNumber),
    status: oneOf(raw.status, ADMIT_CARD_STATUSES),
    documentVersion: count(raw.documentVersion ?? 1),
    generatedAt: nullableText(raw.generatedAt),
    publishedAt: nullableText(raw.publishedAt),
  };
}

export function parseAdmitCardPage(payload: unknown): AdmitCardPage {
  return parseEnvelope(payload, 'admit cards', (data) => {
    const raw = record(data);
    return { items: list(raw.items).map(readAdminCard), page: pageInfo(raw) };
  });
}

export function parseGenerateCardsResult(payload: unknown): GenerateAdmitCardsResult {
  return parseEnvelope(payload, 'admit card generation', (data) => {
    const raw = record(data);
    return {
      generated: count(raw.generated),
      alreadyExisting: count(raw.alreadyExisting ?? 0),
      skipped: list(raw.skipped ?? []).map((entry) => {
        const skipped = record(entry);
        return { allocationId: text(skipped.allocationId), reason: text(skipped.reason) };
      }),
    };
  });
}

export function parsePublishCardsResult(payload: unknown): PublishAdmitCardsResult {
  return parseEnvelope(payload, 'admit card publication', (data) => {
    const raw = record(data);
    return {
      published: count(raw.published),
      notified: count(raw.notified ?? 0),
      publishedAt: nullableText(raw.publishedAt),
    };
  });
}

// ---- Student ------------------------------------------------------------------------------

function reason(value: unknown): Level3NotEligibleReason | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new ShapeError();
  return NOT_ELIGIBLE_REASONS.find((known) => known === value) ?? 'OTHER';
}

function readStudentAllocation(value: unknown): StudentAllocation {
  const raw = record(value);
  return {
    allocationId: text(raw.allocationId),
    examId: nullableText(raw.examId),
    examName: nullableText(raw.examName),
    venueName: text(raw.venueName),
    address: text(raw.address),
    city: nullableText(raw.city),
    state: nullableText(raw.state),
    pincode: nullableText(raw.pincode),
    examDate: day(raw.examDate),
    reportingTime: clock(raw.reportingTime),
    startTime: clock(raw.startTime),
    endTime: clock(raw.endTime),
    rollNumber: text(raw.rollNumber),
  };
}

export function parseStudentLevel3(payload: unknown): StudentLevel3 {
  return parseEnvelope(payload, 'Level 3 allocation', (data) => {
    const raw = record(data);
    const confirmation =
      raw.confirmation === null || raw.confirmation === undefined ? null : record(raw.confirmation);
    return {
      eligible: bool(raw.eligible),
      shortlisted: raw.shortlisted === true,
      reason: reason(raw.reason),
      allocation:
        raw.allocation === null || raw.allocation === undefined
          ? null
          : readStudentAllocation(raw.allocation),
      attendanceStatus:
        raw.attendanceStatus === null || raw.attendanceStatus === undefined
          ? null
          : oneOf(raw.attendanceStatus, ATTENDANCE_STATUSES),
      confirmation: confirmation
        ? {
            opensAt: nullableText(confirmation.opensAt),
            closesAt: nullableText(confirmation.closesAt),
            open: bool(confirmation.open),
          }
        : null,
      admitCardAvailable: raw.admitCardStatus === 'AVAILABLE',
    };
  });
}

export function parseAttendanceConfirmation(payload: unknown): AttendanceConfirmation {
  return parseEnvelope(payload, 'attendance confirmation', (data) => {
    const raw = record(data);
    return { confirmed: bool(raw.confirmed), confirmedAt: nullableText(raw.confirmedAt) };
  });
}

// ---- Public verification ------------------------------------------------------------------

export function parseVerification(payload: unknown): AdmitCardVerification {
  return parseEnvelope(payload, 'admit card verification', (data) => {
    const raw = record(data);
    return {
      valid: bool(raw.valid),
      status: oneOf(raw.status, VERIFY_STATUSES),
      studentName: nullableText(raw.studentName),
      rollNumber: nullableText(raw.rollNumber),
      examDate: nullableText(raw.examDate),
      venue: nullableText(raw.venue),
      slot: nullableText(raw.slot),
    };
  });
}
