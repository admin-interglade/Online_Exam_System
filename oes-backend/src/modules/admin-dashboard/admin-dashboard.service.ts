import type { Kysely } from 'kysely';

import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';

import { AdminDashboardRepository } from './admin-dashboard.repository.js';
import {
  type DashboardExamDto,
  type DashboardOverviewDto,
  type ExamsSummaryDto,
  type ExamsSummaryQuery,
  PAYMENT_GROUPS,
  type PaymentGroup,
  type PaymentsSummaryDto,
  type PeriodQuery,
  type ProctoringSummaryDto,
  type RegistrationsSummaryDto,
  type StudentsSummaryDto,
  type StudentsSummaryQuery,
} from './admin-dashboard.schemas.js';
import {
  currentPeriods,
  MAX_PERIOD_DAYS,
  type ReportingPeriod,
  resolvePeriod,
} from './reporting-period.js';

/**
 * Payment status → dashboard group. Every status allowed by `ck_payments_status`
 * (migration 202612020010) is in exactly one group, so group totals never double count.
 * PARTIALLY_REFUNDED stays PAID: the payment succeeded and part of it was kept.
 */
export const PAYMENT_STATUS_GROUPS: Readonly<Record<string, PaymentGroup>> = {
  SUCCEEDED: 'PAID',
  PARTIALLY_REFUNDED: 'PAID',
  CREATED: 'PENDING',
  PENDING: 'PENDING',
  FAILED: 'UNSUCCESSFUL',
  CANCELLED: 'UNSUCCESSFUL',
  REFUNDED: 'REFUNDED',
};

/** `ck_exam_registrations_status` (migration 202612020009). */
const EXAM_REGISTRATION_STATUSES = ['PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED'] as const;

const toCount = (value: string | number | bigint) => Number(value);

/** Adds decimal strings exactly (2 decimal places, as stored in `numeric(12, 2)`). */
function addMoney(a: string, b: string): string {
  const cents = (value: string) => {
    const negative = value.startsWith('-');
    const [whole = '0', fraction = ''] = value.replace(/^-/, '').split('.');
    const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
    return negative ? -amount : amount;
  };
  const total = cents(a) + cents(b);
  const sign = total < 0n ? '-' : '';
  const abs = total < 0n ? -total : total;
  return `${sign}${(abs / 100n).toString()}.${(abs % 100n).toString().padStart(2, '0')}`;
}

function sumAmounts(
  entries: readonly { currency: string; amount: string }[],
): { currency: string; amount: string }[] {
  const totals = new Map<string, string>();
  for (const { currency, amount } of entries) {
    totals.set(currency, addMoney(totals.get(currency) ?? '0', amount));
  }
  return [...totals]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amount]) => ({ currency, amount }));
}

/**
 * Payment rows (one per status and currency) → every schema status (zeros included) and the
 * PAID / PENDING / UNSUCCESSFUL / REFUNDED groups, with exact per-currency amounts. Shared with
 * the School Admin dashboard so both apply the same grouping.
 */
export function summarizePayments(
  rows: readonly { status: string; currency: string; count: string | number; amount: string }[],
): Pick<PaymentsSummaryDto, 'total' | 'byStatus' | 'byGroup'> {
  const statuses = [
    ...new Set([...Object.keys(PAYMENT_STATUS_GROUPS), ...rows.map((r) => r.status)]),
  ];
  const byStatus = statuses.map((status) => {
    const matching = rows.filter((row) => row.status === status);
    return {
      status,
      // A status added later without a mapping is shown as pending rather than dropped.
      group: PAYMENT_STATUS_GROUPS[status] ?? ('PENDING' as const),
      count: matching.reduce((sum, row) => sum + toCount(row.count), 0),
      amounts: sumAmounts(matching),
    };
  });
  return {
    total: byStatus.reduce((sum, entry) => sum + entry.count, 0),
    byStatus,
    byGroup: PAYMENT_GROUPS.map((group) => {
      const members = byStatus.filter((entry) => entry.group === group);
      return {
        group,
        statuses: members.map((entry) => entry.status),
        count: members.reduce((sum, entry) => sum + entry.count, 0),
        amounts: sumAmounts(members.flatMap((entry) => entry.amounts)),
      };
    }),
  };
}

function eachDay(period: ReportingPeriod): string[] {
  const days: string[] = [];
  for (
    let at = new Date(`${period.from}T00:00:00Z`);
    at.toISOString().slice(0, 10) <= period.to;
    at = new Date(at.getTime() + 86_400_000)
  ) {
    days.push(at.toISOString().slice(0, 10));
  }
  return days;
}

/**
 * Portal Admin dashboard (operations overview). Read-only aggregates of the caller's
 * organization. Reads are not audited (no data changes and no student-level rows leave the
 * service); denied requests are audited by `requireAccess`.
 */
export class AdminDashboardService {
  constructor(
    private readonly deps: {
      readonly db: Kysely<Database>;
      readonly timeZone: string;
      readonly now?: () => Date;
    },
  ) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private repository() {
    return new AdminDashboardRepository(this.deps.db);
  }

  /** What the dashboard can show and how its reporting days are defined. */
  overview(principal: Principal): DashboardOverviewDto {
    requireTenant(principal);
    const now = this.now();
    const { today, currentWeek } = currentPeriods(now, this.deps.timeZone);
    const available = (supportsDateRange: boolean) => ({
      available: true,
      reason: null,
      supportsDateRange,
    });
    // Bulk uploads and system alerts have no tables or modules yet; never report fake zeros.
    const missing = {
      available: false,
      reason: 'NOT_IMPLEMENTED' as const,
      supportsDateRange: false,
    };
    return {
      generatedAt: now.toISOString(),
      timeZone: this.deps.timeZone,
      today,
      currentWeek,
      maxRangeDays: MAX_PERIOD_DAYS,
      widgets: {
        students: available(false),
        registrations: available(true),
        payments: available(true),
        exams: available(false),
        proctoring: available(false),
        bulkUploads: missing,
        systemAlerts: missing,
      },
    };
  }

  async students(principal: Principal, query: StudentsSummaryQuery): Promise<StudentsSummaryDto> {
    const tenant = requireTenant(principal);
    const repository = this.repository();
    const [schools, students, byStatus, byCategory, bySchool] = await Promise.all([
      repository.schoolTotals(tenant),
      repository.studentTotals(tenant),
      repository.studentsByAccountStatus(tenant),
      repository.studentsByCategory(tenant),
      repository.studentsBySchool(tenant, query.schoolLimit),
    ]);
    const totalStudents = toCount(students.total);
    const listedStudents = bySchool.reduce((sum, row) => sum + toCount(row.count), 0);
    const atUnlistedSchool = toCount(students.at_unlisted_school);
    return {
      generatedAt: this.now().toISOString(),
      schools: { total: toCount(schools.total), active: toCount(schools.active) },
      students: {
        total: totalStudents,
        pendingCategoryReview: toCount(students.pending_category_review),
        atUnlistedSchool,
        byAccountStatus: byStatus.map((row) => ({ status: row.status, count: toCount(row.count) })),
      },
      byCategory: byCategory.map((row) => ({
        categoryId: row.category_id,
        code: row.code,
        name: row.name,
        isActive: row.is_active,
        count: toCount(row.count),
      })),
      bySchool: {
        items: bySchool.map((row) => ({
          schoolId: row.school_id,
          name: row.name,
          city: row.city,
          isActive: row.is_active,
          count: toCount(row.count),
        })),
        remainingSchools: Math.max(0, toCount(schools.total) - bySchool.length),
        remainingStudents: Math.max(0, totalStudents - atUnlistedSchool - listedStudents),
      },
    };
  }

  async registrations(principal: Principal, query: PeriodQuery): Promise<RegistrationsSummaryDto> {
    const tenant = requireTenant(principal);
    const now = this.now();
    const { timeZone } = this.deps;
    const range = resolvePeriod(query, now, timeZone);
    const { today, currentWeek } = currentPeriods(now, timeZone);
    const bounds = { today, currentWeek, range, timeZone };
    const repository = this.repository();
    const [students, exams, examStatuses, perDay] = await Promise.all([
      repository.studentRegistrationCounts(tenant, bounds),
      repository.examRegistrationCounts(tenant, bounds),
      repository.examRegistrationsByStatus(tenant, range, timeZone),
      repository.registrationsPerDay(tenant, range, timeZone),
    ]);
    const byDay = new Map(perDay.map((row) => [row.day, row]));
    const statusCounts = new Map(examStatuses.map((row) => [row.status, toCount(row.count)]));
    return {
      generatedAt: now.toISOString(),
      timeZone,
      today,
      currentWeek,
      range,
      studentRegistrations: {
        today: toCount(students.today),
        currentWeek: toCount(students.current_week),
        inRange: toCount(students.in_range),
      },
      examRegistrations: {
        today: toCount(exams.today),
        currentWeek: toCount(exams.current_week),
        inRange: toCount(exams.in_range),
        inRangeByStatus: [...new Set([...EXAM_REGISTRATION_STATUSES, ...statusCounts.keys()])].map(
          (status) => ({ status, count: statusCounts.get(status) ?? 0 }),
        ),
      },
      daily: eachDay(range).map((date) => {
        const row = byDay.get(date);
        return {
          date,
          studentRegistrations: row ? toCount(row.students) : 0,
          examRegistrations: row ? toCount(row.exams) : 0,
        };
      }),
    };
  }

  async payments(principal: Principal, query: PeriodQuery): Promise<PaymentsSummaryDto> {
    const tenant = requireTenant(principal);
    const now = this.now();
    const { timeZone } = this.deps;
    const range = resolvePeriod(query, now, timeZone);
    const rows = await this.repository().paymentsByStatus(tenant, range, timeZone);
    return { generatedAt: now.toISOString(), timeZone, range, ...summarizePayments(rows) };
  }

  async exams(principal: Principal, query: ExamsSummaryQuery): Promise<ExamsSummaryDto> {
    const tenant = requireTenant(principal);
    const now = this.now();
    const repository = this.repository();
    const [totals, live, upcoming] = await Promise.all([
      repository.examPhaseTotals(tenant, now),
      repository.examsWithAttempts(tenant, now, 'live', query.limit),
      repository.examsWithAttempts(tenant, now, 'upcoming', query.limit),
    ]);
    const toDto = (row: (typeof live)[number]): DashboardExamDto => ({
      id: row.id,
      code: row.code,
      title: row.title,
      status: row.status,
      startsAt: row.starts_at.toISOString(),
      endsAt: row.ends_at?.toISOString() ?? null,
      durationMinutes: row.duration_minutes,
      categoryName: row.category_name,
      levelName: row.level_name,
      confirmedRegistrations: toCount(row.confirmed_registrations),
      attempts: {
        total: toCount(row.attempts_total),
        inProgress: toCount(row.attempts_in_progress),
        submitted: toCount(row.attempts_submitted),
        abandoned: toCount(row.attempts_abandoned),
        disqualified: toCount(row.attempts_disqualified),
      },
    });
    return {
      generatedAt: now.toISOString(),
      live: { total: toCount(totals.live), items: live.map(toDto) },
      upcoming: { total: toCount(totals.upcoming), items: upcoming.map(toDto) },
    };
  }

  async proctoring(principal: Principal): Promise<ProctoringSummaryDto> {
    const tenant = requireTenant(principal);
    const row = await this.repository().pendingProctoringReview(tenant);
    return {
      generatedAt: this.now().toISOString(),
      pendingReview: toCount(row.pending_flags),
      attemptsAffected: toCount(row.attempts),
      examsAffected: toCount(row.exams),
      oldestPendingAt: row.oldest_captured_at
        ? new Date(row.oldest_captured_at).toISOString()
        : null,
    };
  }
}
