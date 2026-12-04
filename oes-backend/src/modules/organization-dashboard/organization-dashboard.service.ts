import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import type { Database } from '../../database/schema.js';
import {
  currentPeriods,
  daysInPeriod,
  MAX_PERIOD_DAYS,
  type ReportingPeriod,
  summarizePayments,
} from '../admin-dashboard/index.js';
import {
  defaultPeriod,
  MIN_RANKING_RESULTS,
  rate,
  resolveDashboardPeriod,
  toPercentage,
} from '../school-admin-dashboard/index.js';

import {
  type Filters,
  OrganizationDashboardRepository,
  type ParticipationRow,
} from './organization-dashboard.repository.js';
import {
  addParticipation,
  funnelStages,
  MIN_PARTICIPATION_REGISTRATIONS,
  NO_PARTICIPATION,
  type OrganizationScope,
  participation,
  type ParticipationCounts,
  PROCTORING_SEVERITIES,
  requireOrganizationScope,
  REVIEW_STATUSES,
  trendBuckets,
  trendGranularity,
} from './organization-dashboard.rules.js';
import type {
  DashboardFilter,
  ExamPerformanceDto,
  ExamPerformanceQuery,
  OverviewDto,
  ProctoringDto,
  ProctoringQuery,
  RegistrationsDto,
  RegistrationsQuery,
  SchoolDashboardDto,
  SchoolDashboardQuery,
  SummaryDto,
  SummaryQuery,
  TopSchoolsDto,
  TopSchoolsQuery,
  WidgetId,
} from './organization-dashboard.schemas.js';

const toCount = (value: string | number | bigint | null | undefined) => Number(value ?? 0);

const EXAM_OPTION_LIMIT = 200;

/** Which filters each widget's endpoint accepts (mirrors the query schemas). */
const WIDGET_FILTERS: Readonly<Record<WidgetId, readonly DashboardFilter[]>> = {
  summary: ['schoolId', 'categoryId'],
  registrations: ['period', 'schoolId', 'categoryId', 'examLevelId', 'examId'],
  examPerformance: ['period', 'schoolId', 'categoryId', 'examLevelId', 'examId'],
  topSchools: ['period', 'categoryId', 'examLevelId', 'examId'],
  proctoring: ['period', 'schoolId', 'categoryId', 'examLevelId', 'examId'],
};

function countsOf(row: ParticipationRow): ParticipationCounts {
  return {
    registered: toCount(row.registered),
    appeared: toCount(row.appeared),
    resultsPublished: toCount(row.results_published),
    passed: toCount(row.passed),
  };
}

/** Per-row figures summed into groups; rates recomputed from the sums, never averaged. */
function groupBy<V extends object>(
  rows: readonly ParticipationRow[],
  key: (row: ParticipationRow) => string | null,
  describe: (row: ParticipationRow) => V,
) {
  const groups = new Map<string, { info: V; counts: ParticipationCounts; exams: Set<string> }>();
  for (const row of rows) {
    const id = key(row);
    if (id === null) continue;
    const group = groups.get(id) ?? {
      info: describe(row),
      counts: NO_PARTICIPATION,
      exams: new Set<string>(),
    };
    group.counts = addParticipation(group.counts, countsOf(row));
    group.exams.add(row.exam_id);
    groups.set(id, group);
  }
  return [...groups.values()];
}

/**
 * Organization Admin dashboard: read-only aggregates across the caller's organization (from the
 * session). Reads are not audited (nothing changes and no personal data is returned); denials are
 * audited by `requireAccess`. Calculation rules: docs/organization-dashboard-api.md.
 */
export class OrganizationDashboardService {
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
    return new OrganizationDashboardRepository(this.deps.db);
  }

  /**
   * Checks every filter id against the caller's organization: an id the organization does not
   * have (another organization's, or none) is a 400 naming the field, and an exam that does not
   * match the chosen level or category is a 400 too (it would silently show nothing).
   */
  private async checkFilters(scope: OrganizationScope, filters: Filters): Promise<void> {
    if (!filters.schoolId && !filters.categoryId && !filters.examLevelId && !filters.examId) {
      return;
    }
    const found = await this.repository().filterRecords(scope, filters);
    const issues: { field: string; issue: string }[] = [];
    if (filters.schoolId && !found?.school) {
      issues.push({ field: 'schoolId', issue: 'no such school in your organization' });
    }
    if (filters.categoryId && !found?.category) {
      issues.push({ field: 'categoryId', issue: 'no such category in your organization' });
    }
    if (filters.examLevelId && !found?.level) {
      issues.push({ field: 'examLevelId', issue: 'no such exam level in your organization' });
    }
    if (filters.examId) {
      if (!found?.exam_level_id) {
        issues.push({ field: 'examId', issue: 'no such exam in your organization' });
      } else if (filters.examLevelId && found.exam_level_id !== filters.examLevelId) {
        issues.push({ field: 'examId', issue: 'the exam is not at the selected exam level' });
      }
    }
    if (issues.length > 0) throw AppError.validation(issues);
  }

  private async begin(
    principal: Principal,
    query: Filters & { from?: string | undefined; to?: string | undefined },
  ) {
    const scope = requireOrganizationScope(principal);
    const now = this.now();
    const { timeZone } = this.deps;
    const range = resolveDashboardPeriod(query, now, timeZone);
    await this.checkFilters(scope, query);
    return { scope, now, timeZone, range, period: { range, timeZone } };
  }

  async overview(principal: Principal): Promise<OverviewDto> {
    const scope = requireOrganizationScope(principal);
    const now = this.now();
    const { timeZone } = this.deps;
    const repository = this.repository();
    const [organization, schools, categories, levels, exams] = await Promise.all([
      repository.organization(scope),
      repository.schools(scope),
      repository.categories(scope),
      repository.examLevels(scope),
      repository.exams(scope, EXAM_OPTION_LIMIT),
    ]);
    if (!organization) throw AppError.forbidden(undefined, 'organization-not-found');
    const widget = (id: WidgetId) => ({
      available: true,
      reason: null,
      filters: [...WIDGET_FILTERS[id]],
    });
    return {
      generatedAt: now.toISOString(),
      organization,
      timeZone,
      today: currentPeriods(now, timeZone).today.to,
      defaultPeriod: defaultPeriod(now, timeZone),
      maxRangeDays: MAX_PERIOD_DAYS,
      widgets: {
        summary: widget('summary'),
        registrations: widget('registrations'),
        examPerformance: widget('examPerformance'),
        topSchools: widget('topSchools'),
        proctoring: widget('proctoring'),
      },
      // No exam cycles exist (exams are not grouped into cycles); never fake the filter.
      filters: { examCycle: { available: false, reason: 'NOT_IMPLEMENTED' } },
      filterOptions: {
        schools: schools.map((row) => ({
          id: row.id,
          code: row.code,
          name: row.name,
          isActive: row.is_active,
        })),
        categories: categories.map((row) => ({
          id: row.id,
          name: row.name,
          isActive: row.is_active,
        })),
        examLevels: levels.map((row) => ({
          id: row.id,
          name: row.name,
          sequence: row.sequence,
          isActive: row.is_active,
        })),
        exams: exams.map((row) => ({
          id: row.id,
          code: row.code,
          title: row.title,
          examLevelId: row.exam_level_id,
          categoryId: row.category_id,
          startsAt: row.starts_at?.toISOString() ?? null,
        })),
      },
    };
  }

  async summary(principal: Principal, query: SummaryQuery): Promise<SummaryDto> {
    const scope = requireOrganizationScope(principal);
    await this.checkFilters(scope, query);
    const repository = this.repository();
    const [schools, byStatus, bySchool] = await Promise.all([
      repository.schoolCounts(scope, query),
      repository.studentsByStatus(scope, query),
      repository.studentsBySchool(scope, query),
    ]);
    const statusCount = (status: string) =>
      toCount(byStatus.find((row) => row.status === status)?.count);
    const total = byStatus.reduce((sum, row) => sum + toCount(row.count), 0);
    const active = statusCount('ACTIVE');
    const pendingPayment = statusCount('PENDING_PAYMENT');
    return {
      generatedAt: this.now().toISOString(),
      schools: {
        total: toCount(schools.total),
        active: toCount(schools.active),
        inactive: toCount(schools.total) - toCount(schools.active),
      },
      students: {
        total,
        active,
        pendingPayment,
        inactive: total - active - pendingPayment,
        byStatus: byStatus.map((row) => ({ status: row.status, count: toCount(row.count) })),
        atUnlistedSchool: byStatus.reduce((sum, row) => sum + toCount(row.unlisted), 0),
      },
      bySchool: bySchool.map((row) => {
        const schoolTotal = toCount(row.total);
        const schoolActive = toCount(row.active);
        const schoolPending = toCount(row.pending_payment);
        return {
          schoolId: row.school_id,
          code: row.code,
          name: row.name,
          isActive: row.is_active,
          total: schoolTotal,
          active: schoolActive,
          pendingPayment: schoolPending,
          inactive: schoolTotal - schoolActive - schoolPending,
        };
      }),
    };
  }

  async registrations(principal: Principal, query: RegistrationsQuery): Promise<RegistrationsDto> {
    const { scope, now, timeZone, range, period } = await this.begin(principal, query);
    const granularity = trendGranularity(daysInPeriod(range));
    const repository = this.repository();
    const [funnel, trend] = await Promise.all([
      repository.funnel(scope, period, query),
      repository.funnelTrend(scope, period, query, granularity),
    ]);
    const byStart = new Map(trend.map((row) => [row.period_start, row]));
    return {
      generatedAt: now.toISOString(),
      timeZone,
      range,
      funnel: funnelStages({
        registered: toCount(funnel.registered),
        paid: toCount(funnel.paid),
        appeared: toCount(funnel.appeared),
        qualified: toCount(funnel.qualified),
      }),
      trend: {
        granularity,
        points: trendBuckets(range, granularity).map((periodStart) => ({
          periodStart,
          registered: toCount(byStart.get(periodStart)?.registered),
          paid: toCount(byStart.get(periodStart)?.paid),
        })),
      },
    };
  }

  async examPerformance(
    principal: Principal,
    query: ExamPerformanceQuery,
  ): Promise<ExamPerformanceDto> {
    const { scope, now, timeZone, range, period } = await this.begin(principal, query);
    const rows = await this.repository().participation(scope, period, now, query);
    const totals = rows.reduce(
      (sum, row) => addParticipation(sum, countsOf(row)),
      NO_PARTICIPATION,
    );
    return {
      generatedAt: now.toISOString(),
      timeZone,
      range,
      totals: { exams: new Set(rows.map((row) => row.exam_id)).size, ...participation(totals) },
      byLevel: groupBy(
        rows,
        (row) => row.exam_level_id,
        (row) => ({
          examLevelId: row.exam_level_id,
          levelName: row.level_name,
          sequence: row.level_sequence,
        }),
      )
        .sort((a, b) => a.info.sequence - b.info.sequence)
        .map((group) => ({
          ...group.info,
          exams: group.exams.size,
          ...participation(group.counts),
        })),
      byExam: groupBy(
        rows,
        (row) => row.exam_id,
        (row) => ({
          examId: row.exam_id,
          code: row.code,
          title: row.title,
          startsAt: row.starts_at.toISOString(),
          examLevelId: row.exam_level_id,
          levelName: row.level_name,
          categoryName: row.category_name,
        }),
      ).map((group) => ({ ...group.info, ...participation(group.counts) })),
      bySchool: groupBy(
        rows,
        (row) => row.school_id,
        (row) => ({
          schoolId: row.school_id ?? '',
          code: row.school_code,
          name: row.school_name ?? '',
        }),
      )
        .sort(
          (a, b) =>
            b.counts.registered - a.counts.registered || a.info.name.localeCompare(b.info.name),
        )
        .map((group) => ({ ...group.info, ...participation(group.counts) })),
    };
  }

  async topSchools(principal: Principal, query: TopSchoolsQuery): Promise<TopSchoolsDto> {
    const { scope, now, timeZone, range, period } = await this.begin(principal, query);
    const rows = await this.repository().schoolRanking(scope, period, now, query, {
      metric: query.metric,
      minResults: MIN_RANKING_RESULTS,
      minRegistered: MIN_PARTICIPATION_REGISTRATIONS,
    });
    const performance = query.metric === 'performance';
    return {
      generatedAt: now.toISOString(),
      timeZone,
      range,
      criteria: performance
        ? {
            metric: 'performance',
            description:
              "Mean of each student's best published percentage per exam, for exams that " +
              'started in the period. Active schools only.',
            minimum: { field: 'results', value: MIN_RANKING_RESULTS },
            tieRule: 'SHARED_RANK',
            displayOrder: 'rank, then more results, then school name',
          }
        : {
            metric: 'participation',
            description:
              'Students who started the exam ÷ confirmed registrations, for exams that started ' +
              'in the period. Active schools only.',
            minimum: { field: 'registered', value: MIN_PARTICIPATION_REGISTRATIONS },
            tieRule: 'SHARED_RANK',
            displayOrder: 'rank, then more registrations, then school name',
          },
      rankedSchools: toCount(rows[0]?.ranked_schools),
      participatingSchools: toCount(rows[0]?.participating_schools),
      organizationAveragePercentage: toPercentage(rows[0]?.organization_average),
      items: rows
        .filter((row) => row.position !== null)
        .slice(0, query.limit)
        .map((row) => {
          const registered = toCount(row.registered);
          const appeared = toCount(row.appeared);
          const results = toCount(row.results);
          return {
            rank: toCount(row.position),
            schoolId: row.school_id,
            code: row.code,
            name: row.name,
            totalStudents: toCount(row.total_students),
            registered,
            appeared,
            participationRate: rate(appeared, registered),
            results,
            averagePercentage: toPercentage(row.average),
            passRate: rate(toCount(row.passed), results),
          };
        }),
    };
  }

  private async proctoringCounts(
    scope: OrganizationScope,
    period: { range: ReportingPeriod; timeZone: string },
    filters: Filters,
  ) {
    const repository = this.repository();
    const [totals, reviews] = await Promise.all([
      repository.proctoringTotals(scope, period, filters),
      repository.reviewsByStatus(scope, period, filters),
    ]);
    const severities = {
      INFO: toCount(totals.info),
      WARNING: toCount(totals.warning),
      CRITICAL: toCount(totals.critical),
    };
    const reviewCount = (status: string) =>
      toCount(reviews.find((row) => row.review_status === status)?.count);
    const byStatus = REVIEW_STATUSES.map((status) => ({ status, count: reviewCount(status) }));
    const reviewTotal = byStatus.reduce((sum, row) => sum + row.count, 0);
    return {
      incidents: severities.WARNING + severities.CRITICAL,
      bySeverity: PROCTORING_SEVERITIES.map((severity) => ({
        severity,
        count: severities[severity],
      })),
      attemptsWithIncidents: toCount(totals.attempts_with_incidents),
      reviews: {
        total: reviewTotal,
        byStatus,
        pending: reviewCount('PENDING'),
        reviewed: reviewTotal - reviewCount('PENDING'),
      },
    };
  }

  async proctoring(principal: Principal, query: ProctoringQuery): Promise<ProctoringDto> {
    const { scope, now, timeZone, range, period } = await this.begin(principal, query);
    const repository = this.repository();
    const [totals, byType, bySchool] = await Promise.all([
      this.proctoringCounts(scope, period, query),
      repository.incidentsByType(scope, period, query),
      repository.proctoringBySchool(scope, period, query),
    ]);
    return {
      generatedAt: now.toISOString(),
      timeZone,
      range,
      totals,
      byEventType: byType.map((row) => ({
        eventType: row.event_type,
        incidents: toCount(row.incidents),
      })),
      bySchool: bySchool.map((row) => ({
        schoolId: row.school_id,
        code: row.code,
        name: row.name,
        incidents: toCount(row.incidents),
        critical: toCount(row.critical),
        attemptsWithIncidents: toCount(row.attempts_with_incidents),
        pendingReviews: toCount(row.pending_reviews),
      })),
    };
  }

  /**
   * One school's figures for the drill-down. The school must belong to the caller's
   * organization: another organization's school (or none) is a 404, revealing nothing.
   */
  async school(
    principal: Principal,
    schoolId: string,
    query: SchoolDashboardQuery,
  ): Promise<SchoolDashboardDto> {
    const scope = requireOrganizationScope(principal);
    const repository = this.repository();
    const school = await repository.school(scope, schoolId);
    if (!school) throw AppError.notFound('school');
    const { now, timeZone, range, period } = await this.begin(principal, query);
    const filters: Filters = { ...query, schoolId };
    const [students, funnel, payments, rows, average, proctoring] = await Promise.all([
      repository.studentsByStatus(scope, filters),
      repository.funnel(scope, period, filters),
      repository.paymentsByStatus(scope, schoolId, period, filters),
      repository.participation(scope, period, now, filters),
      repository.schoolAverage(scope, schoolId, period, now, filters),
      this.proctoringCounts(scope, period, filters),
    ]);
    const statusCount = (status: string) =>
      toCount(students.find((row) => row.status === status)?.count);
    const total = students.reduce((sum, row) => sum + toCount(row.count), 0);
    const totals = rows.reduce(
      (sum, row) => addParticipation(sum, countsOf(row)),
      NO_PARTICIPATION,
    );
    return {
      generatedAt: now.toISOString(),
      timeZone,
      range,
      school: {
        id: school.id,
        code: school.code,
        name: school.name,
        city: school.city,
        isActive: school.is_active,
      },
      students: {
        total,
        active: statusCount('ACTIVE'),
        pendingPayment: statusCount('PENDING_PAYMENT'),
        inactive: total - statusCount('ACTIVE') - statusCount('PENDING_PAYMENT'),
      },
      registrations: {
        funnel: funnelStages({
          registered: toCount(funnel.registered),
          paid: toCount(funnel.paid),
          appeared: toCount(funnel.appeared),
          qualified: toCount(funnel.qualified),
        }),
      },
      payments: summarizePayments(payments),
      performance: {
        totals: { exams: new Set(rows.map((row) => row.exam_id)).size, ...participation(totals) },
        averagePercentage: toPercentage(average),
        byExam: rows.map((row) => ({
          examId: row.exam_id,
          code: row.code,
          title: row.title,
          startsAt: row.starts_at.toISOString(),
          examLevelId: row.exam_level_id,
          levelName: row.level_name,
          categoryName: row.category_name,
          ...participation(countsOf(row)),
        })),
      },
      proctoring,
    };
  }
}
