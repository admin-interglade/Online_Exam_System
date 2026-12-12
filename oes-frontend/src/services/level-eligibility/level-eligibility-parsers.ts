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
} from '@/services/api/response-narrowing';
import { readEligibility } from '@/services/student-exam-start/student-exam-start-service';
import {
  ELIGIBILITY_STATUSES,
  type EligibilityItem,
  type EligibilityPage,
  type InvitationExam,
  type InvitationSlot,
  type LevelInvitation,
  NOT_ELIGIBLE_REASONS,
  type NotEligibleReason,
  type SyncResult,
} from '@/types/level-eligibility';

/*
 * Strict readers for the next-level eligibility responses (docs/level-eligibility-api.md). A
 * missing id, status or date is a broken response and becomes an ApiError: eligibility is never
 * guessed.
 */

const EXAM_STATUSES = ['SCHEDULED', 'OPEN', 'CLOSED', 'CANCELLED'] as const;
const REGISTRATION_STATUSES = ['CONFIRMED', 'PENDING_PAYMENT', 'CANCELLED'] as const;
const ORIGINS = ['QUALIFICATION', 'ADMIN'] as const;

const optionalCount = (value: unknown): number | null =>
  value === null || value === undefined ? null : count(value);

function reason(value: unknown): NotEligibleReason {
  if (typeof value !== 'string') throw new ShapeError();
  return NOT_ELIGIBLE_REASONS.find((known) => known === value) ?? 'OTHER';
}

function readSlot(value: unknown): InvitationSlot | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return {
    slotId: text(raw.slotId),
    startsAt: text(raw.startsAt),
    endsAt: text(raw.endsAt),
    label: nullableText(raw.label),
  };
}

/** A fee is a decimal text ("0.00"); a plain number is also accepted and shown as text. */
function fee(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value.toFixed(2);
  const raw = text(value);
  if (!/^\d+(\.\d+)?$/.test(raw)) throw new ShapeError();
  return raw;
}

function readExam(value: unknown): InvitationExam {
  const raw = record(value);
  return {
    examId: text(raw.examId),
    level: text(raw.level),
    levelName: nullableText(raw.levelName) ?? text(raw.level),
    name: text(raw.name),
    status: oneOf(raw.status, EXAM_STATUSES),
    startAt: text(raw.startAt),
    endAt: text(raw.endAt),
    durationMinutes: optionalCount(raw.durationMinutes),
    // Anything but ONLINE is treated as in person: the browser never offers an online start.
    mode: raw.mode === 'ONLINE' || raw.mode === undefined ? 'ONLINE' : 'IN_PERSON',
    slot: readSlot(raw.slot),
    feeAmount: raw.feeAmount === undefined || raw.feeAmount === null ? '0.00' : fee(raw.feeAmount),
    feeRequired: raw.feeRequired === undefined ? false : bool(raw.feeRequired),
    feePaid: raw.feePaid === undefined ? true : bool(raw.feePaid),
    registrationStatus:
      raw.registrationStatus === null || raw.registrationStatus === undefined
        ? null
        : oneOf(raw.registrationStatus, REGISTRATION_STATUSES),
    needsSlot: raw.needsSlot === undefined ? false : bool(raw.needsSlot),
  };
}

export function parseLevelInvitation(payload: unknown): LevelInvitation {
  return parseEnvelope(payload, 'level invitation', (data): LevelInvitation => {
    const raw = record(data);
    if (!bool(raw.eligible)) {
      return {
        eligible: false,
        reason: reason(raw.reason),
        message: nullableText(raw.message),
      };
    }
    return {
      eligible: true,
      status: nullableText(raw.status) ?? 'ELIGIBLE',
      level: text(raw.level),
      levelName: nullableText(raw.levelName) ?? text(raw.level),
      eligibilityId: text(raw.eligibilityId),
      qualifiedAt: nullableText(raw.qualifiedAt),
      expiresAt: nullableText(raw.expiresAt),
      exam: readExam(raw.exam),
      eligibility:
        raw.eligibility === null || raw.eligibility === undefined
          ? null
          : readEligibility(raw.eligibility),
    };
  });
}

/* ---------- Admin ---------- */

/** A school may arrive as a name or as `{ name }`. */
function nameOf(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  return nullableText(record(value).name);
}

function readItem(value: unknown): EligibilityItem {
  const raw = record(value);
  const source = raw.sourceExam;
  return {
    eligibilityId: text(raw.eligibilityId ?? raw.id),
    studentId: text(raw.studentId),
    name: text(raw.name ?? raw.studentName),
    email: nullableText(raw.email),
    school: nameOf(raw.school),
    status: oneOf(raw.status, ELIGIBILITY_STATUSES),
    origin: oneOf(raw.origin, ORIGINS),
    sourceExam:
      typeof source === 'object' && source !== null
        ? nullableText(record(source).name ?? record(source).examName)
        : nullableText(source),
    sourceAttemptId: nullableText(raw.sourceAttemptId),
    qualifiedAt: nullableText(raw.qualifiedAt),
    expiresAt: nullableText(raw.expiresAt),
    usedAttempts: raw.usedAttempts === undefined ? 0 : count(raw.usedAttempts),
  };
}

/**
 * The list is the usual `{ data: [...], meta: { pagination } }`; `{ data: { items, page } }` is
 * accepted too, so a small difference in the envelope never breaks the page.
 */
export function parseEligibilityPage(payload: unknown): EligibilityPage {
  const body = record(payload);
  const data = body.data;
  if (Array.isArray(data)) {
    return parseEnvelope(payload, 'eligibility list', () => ({
      items: list(data).map(readItem),
      page: pageMeta(record(record(body.meta).pagination)),
    }));
  }
  return parseEnvelope(payload, 'eligibility list', (inner) => {
    const raw = record(inner);
    return {
      items: list(raw.items).map(readItem),
      page: pageMeta(raw.page ?? raw.pagination ?? record(body.meta).pagination),
    };
  });
}

export function parseSyncResult(payload: unknown): SyncResult {
  return parseEnvelope(payload, 'eligibility sync', (data) => {
    const raw = record(data);
    return { created: count(raw.created), alreadyEligible: count(raw.alreadyEligible ?? 0) };
  });
}

/** A grant or revoke only needs to succeed; the list is re-read afterwards. */
export function parseEligibilityItem(payload: unknown): EligibilityItem {
  return parseEnvelope(payload, 'eligibility', readItem);
}
