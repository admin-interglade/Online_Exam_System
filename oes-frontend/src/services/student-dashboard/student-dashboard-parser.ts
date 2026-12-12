import { ApiError } from '@/services/api/api-error';
import {
  type DashboardLatestResult,
  type DashboardLeaderboard,
  type DashboardLevel,
  type DashboardNotification,
  type DashboardPayment,
  type DashboardPractice,
  type DashboardStudyMaterial,
  type DashboardUpcomingExam,
  type ExamWindowStatus,
  type Money,
  type PaymentStatus,
  type QualificationStatus,
  type RegistrationStatus,
  type StudentDashboard,
  type StudyMaterialType,
} from '@/types/student-dashboard';

/*
 * Narrowing parser for R18. Each widget section is parsed on its own: a missing or malformed
 * section becomes null (or an empty list), so one bad section never breaks the whole page.
 * Only whitelisted fields are copied, so anything else the backend sends is dropped.
 */

type UnknownRecord = Record<string, unknown>;

const REGISTRATION_STATUSES: readonly RegistrationStatus[] = [
  'PENDING_PAYMENT',
  'ACTIVE',
  'SUSPENDED',
  'DISABLED',
];
const PAYMENT_STATUSES: readonly PaymentStatus[] = [
  'NOT_APPLICABLE',
  'SPONSORED',
  'PENDING',
  'PROCESSING',
  'PAID',
  'FAILED',
  'REFUNDED',
];
const QUALIFICATION_STATUSES: readonly QualificationStatus[] = [
  'QUALIFIED',
  'NOT_QUALIFIED',
  'PENDING',
];
const WINDOW_STATUSES: readonly ExamWindowStatus[] = ['NOT_OPEN', 'OPEN', 'CLOSED'];
const MATERIAL_TYPES: readonly StudyMaterialType[] = ['PDF', 'DOCUMENT', 'VIDEO', 'IMAGE', 'LINK'];
/** Dashboards show a short list; anything beyond is left to the full screens. */
const MAX_LIST_ITEMS = 10;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T | undefined =>
  allowed.find((item) => item === value);

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function instant(value: unknown): string | null {
  const raw = text(value);
  return raw && !Number.isNaN(Date.parse(raw)) ? raw : null;
}

function money(value: unknown): Money | null {
  if (!isRecord(value)) return null;
  const amountMinor = count(value.amountMinor);
  const currency = text(value.currency);
  return amountMinor !== null && currency && /^[A-Z]{3}$/.test(currency)
    ? { amountMinor, currency }
    : null;
}

function registration(value: unknown): StudentDashboard['registration'] {
  if (!isRecord(value)) return null;
  const status = oneOf(REGISTRATION_STATUSES, value.status);
  return status ? { status } : null;
}

function payment(value: unknown): DashboardPayment | null {
  if (!isRecord(value)) return null;
  const status = oneOf(PAYMENT_STATUSES, value.status);
  if (!status) return null;
  return { status, amountDue: money(value.amountDue), canPay: value.canPay === true };
}

function level(value: unknown): DashboardLevel | null {
  if (!isRecord(value)) return null;
  const current =
    isRecord(value.current) && text(value.current.id) && text(value.current.name)
      ? { id: text(value.current.id) ?? '', name: text(value.current.name) ?? '' }
      : null;
  const qualificationStatus = isRecord(value.qualification)
    ? oneOf(QUALIFICATION_STATUSES, value.qualification.status)
    : undefined;
  const qualification =
    qualificationStatus && isRecord(value.qualification)
      ? { status: qualificationStatus, updatedAt: instant(value.qualification.updatedAt) }
      : null;
  return { current, qualification };
}

function upcomingExam(value: unknown): DashboardUpcomingExam | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  const title = text(value.title);
  const startsAt = instant(value.startsAt);
  const endsAt = instant(value.endsAt);
  const windowStatus = oneOf(WINDOW_STATUSES, value.windowStatus);
  if (!id || !title || !startsAt || !endsAt || !windowStatus) return null;
  return {
    id,
    title,
    levelName: text(value.levelName),
    startsAt,
    endsAt,
    durationMinutes: count(value.durationMinutes),
    timeZone: text(value.timeZone),
    windowStatus,
    startsInSeconds: count(value.startsInSeconds),
    endsInSeconds: count(value.endsInSeconds),
    // Only an open window can be started, whatever the flag says.
    canStart: value.canStart === true && windowStatus === 'OPEN',
    // Absent (an older backend) stays `undefined`, so the hero can fall back to the fee status.
    ...('registrationStatus' in value
      ? { registrationStatus: oneOf(EXAM_REGISTRATION_STATUSES, value.registrationStatus) ?? null }
      : {}),
  };
}

const EXAM_REGISTRATION_STATUSES = ['PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED'] as const;

function practice(value: unknown): DashboardPractice | null {
  if (!isRecord(value)) return null;
  const usedToday = count(value.usedToday);
  const dailyLimit = count(value.dailyLimit);
  const remainingToday = count(value.remainingToday);
  return usedToday !== null && dailyLimit !== null && remainingToday !== null
    ? { usedToday, dailyLimit, remainingToday }
    : null;
}

function latestResult(value: unknown): DashboardLatestResult | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  const title = text(value.title);
  const kind = oneOf(['EXAM', 'PRACTICE'] as const, value.kind);
  const status = oneOf(['PROVISIONAL', 'PUBLISHED'] as const, value.status);
  if (!id || !title || !kind || !status) return null;
  const percentage =
    typeof value.percentage === 'number' && value.percentage >= 0 && value.percentage <= 100
      ? value.percentage
      : null;
  return {
    id,
    title,
    kind,
    status,
    percentage,
    outcome: oneOf(['PASS', 'FAIL', 'DISQUALIFIED'] as const, value.outcome) ?? null,
    completedAt: instant(value.completedAt),
  };
}

function leaderboard(value: unknown): DashboardLeaderboard | null {
  if (!isRecord(value)) return null;
  const rank = count(value.rank);
  if (rank === null || rank < 1) return null;
  return {
    rank,
    totalParticipants: count(value.totalParticipants),
    scopeLabel: text(value.scopeLabel),
  };
}

function studyMaterials(value: unknown): DashboardStudyMaterial[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_LIST_ITEMS).flatMap((item): DashboardStudyMaterial[] => {
    if (!isRecord(item)) return [];
    const id = text(item.id);
    const title = text(item.title);
    if (!id || !title) return [];
    return [
      {
        id,
        title,
        description: text(item.description),
        category: text(item.category),
        materialType: oneOf(MATERIAL_TYPES, item.materialType) ?? null,
        url: text(item.url),
      },
    ];
  });
}

function notifications(value: unknown): DashboardNotification[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_LIST_ITEMS).flatMap((item): DashboardNotification[] => {
    if (!isRecord(item)) return [];
    const id = text(item.id);
    const title = text(item.title);
    const createdAt = instant(item.createdAt);
    const kind = oneOf(['NOTIFICATION', 'ANNOUNCEMENT'] as const, item.kind);
    if (!id || !title || !createdAt || !kind) return [];
    return [
      {
        id,
        kind,
        title,
        message: text(item.message),
        createdAt,
        read: typeof item.read === 'boolean' ? item.read : null,
      },
    ];
  });
}

/** Parses the `{ data: … }` envelope. Throws only when there is no dashboard object at all. */
export function parseStudentDashboard(payload: unknown): StudentDashboard {
  if (!isRecord(payload) || !isRecord(payload.data)) {
    throw new ApiError('unknown', { cause: 'Unexpected student dashboard response shape' });
  }
  const data = payload.data;
  return {
    registration: registration(data.registration),
    payment: payment(data.payment),
    level: level(data.level),
    upcomingExam: upcomingExam(data.upcomingExam),
    practice: practice(data.practice),
    latestResult: latestResult(data.latestResult),
    leaderboard: leaderboard(data.leaderboard),
    studyMaterials: studyMaterials(data.studyMaterials),
    notifications: notifications(data.notifications),
  };
}
