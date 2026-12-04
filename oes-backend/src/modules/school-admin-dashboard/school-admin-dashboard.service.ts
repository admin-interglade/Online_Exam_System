import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import type { Database } from '../../database/schema.js';
import { currentPeriods, MAX_PERIOD_DAYS, summarizePayments } from '../admin-dashboard/index.js';

import {
  type ExamRow,
  type PerformanceRow,
  SchoolAdminDashboardRepository,
} from './school-admin-dashboard.repository.js';
import {
  defaultPeriod,
  MIN_RANKING_RESULTS,
  rankingStatus,
  rate,
  requireSchoolScope,
  resolveSchoolPeriod,
  toPercentage,
} from './school-admin-dashboard.rules.js';
import type {
  DashboardExamDto,
  DashboardFilter,
  ExamsQuery,
  ExamsSummaryDto,
  OverviewDto,
  PaymentsQuery,
  PaymentsSummaryDto,
  PerformanceQuery,
  PerformanceSummaryDto,
  RankingDto,
  RankingQuery,
  StudentsQuery,
  StudentsSummaryDto,
  TopPerformersDto,
  TopPerformersQuery,
  WidgetId,
} from './school-admin-dashboard.schemas.js';

const toCount = (value: string | number | bigint | null | undefined) => Number(value ?? 0);

const EXAM_OPTION_LIMIT = 200;

/** Which filters each widget's endpoint accepts (mirrors the query schemas). */
const WIDGET_FILTERS: Readonly<Record<WidgetId, readonly DashboardFilter[]>> = {
  students: ['grade', 'categoryId'],
  payments: ['period', 'grade', 'categoryId'],
  exams: ['categoryId', 'examLevelId'],
  performance: ['period', 'grade', 'categoryId', 'examLevelId', 'examId'],
  topPerformers: ['period', 'grade', 'categoryId', 'examLevelId', 'examId'],
  ranking: ['period', 'categoryId', 'examLevelId', 'examId'],
  bulkUploads: [],
};

interface Counts {
  registered: number;
  attended: number;
  resultsPublished: number;
  passed: number;
}

function withRates(counts: Counts) {
  return {
    ...counts,
    attendanceRate: rate(counts.attended, counts.registered),
    passRate: rate(counts.passed, counts.resultsPublished),
  };
}

function countsOf(row: PerformanceRow): Counts {
  return {
    registered: toCount(row.registered),
    attended: toCount(row.attended),
    resultsPublished: toCount(row.results_published),
    passed: toCount(row.passed),
  };
}

function addCounts(a: Counts, b: Counts): Counts {
  return {
    registered: a.registered + b.registered,
    attended: a.attended + b.attended,
    resultsPublished: a.resultsPublished + b.resultsPublished,
    passed: a.passed + b.passed,
  };
}

const ZERO: Counts = { registered: 0, attended: 0, resultsPublished: 0, passed: 0 };

/**
 * School Admin dashboard: read-only aggregates of ONE school, the caller's (from the session).
 * Reads are not audited (nothing changes); denied requests are audited by `requireAccess`.
 * Calculation rules: docs/school-admin-dashboard-api.md.
 */
export class SchoolAdminDashboardService {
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
    return new SchoolAdminDashboardRepository(this.deps.db);
  }

  async overview(principal: Principal): Promise<OverviewDto> {
    const scope = requireSchoolScope(principal);
    const now = this.now();
    const { timeZone } = this.deps;
    const repository = this.repository();
    const [school, grades, categories, levels, exams] = await Promise.all([
      repository.school(scope),
      repository.gradesInSchool(scope),
      repository.categories(scope),
      repository.examLevels(scope),
      repository.examOptions(scope, EXAM_OPTION_LIMIT),
    ]);
    // The session guarantees the school exists in the organization; anything else is a
    // misconfigured account, refused like any other out-of-scope request.
    if (!school) throw AppError.forbidden(undefined, 'school-not-found');

    const widget = (id: WidgetId) =>
      id === 'bulkUploads'
        ? // No bulk-upload jobs exist yet (no table or module); never report fake zeros.
          { available: false, reason: 'NOT_IMPLEMENTED' as const, filters: [] }
        : { available: true, reason: null, filters: [...WIDGET_FILTERS[id]] };

    return {
      generatedAt: now.toISOString(),
      school,
      timeZone,
      today: currentPeriods(now, timeZone).today.to,
      defaultPeriod: defaultPeriod(now, timeZone),
      maxRangeDays: MAX_PERIOD_DAYS,
      widgets: {
        students: widget('students'),
        payments: widget('payments'),
        exams: widget('exams'),
        performance: widget('performance'),
        topPerformers: widget('topPerformers'),
        ranking: widget('ranking'),
        bulkUploads: widget('bulkUploads'),
      },
      filterOptions: {
        grades,
        categories: categories.map((row) => ({
          id: row.id,
          name: row.name,
          isActive: row.is_active,
        })),
        examLevels: levels.map((row) => ({
          id: row.id,
          name: row.name,
          isActive: row.is_active,
          sequence: row.sequence,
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

  async students(principal: Principal, query: StudentsQuery): Promise<StudentsSummaryDto> {
    const scope = requireSchoolScope(principal);
    const repository = this.repository();
    const [totals, byStatus, byGrade, byCategory] = await Promise.all([
      repository.studentTotals(scope, query),
      repository.studentsByAccountStatus(scope, query),
      repository.studentsByGrade(scope, query),
      repository.studentsByCategory(scope, query),
    ]);
    return {
      generatedAt: this.now().toISOString(),
      total: toCount(totals.total),
      byAccountStatus: byStatus.map((row) => ({ status: row.status, count: toCount(row.count) })),
      byGrade: byGrade.map((row) => ({ grade: row.grade, count: toCount(row.count) })),
      byCategory: byCategory.map((row) => ({
        categoryId: row.category_id,
        code: row.code,
        name: row.name,
        isActive: row.is_active,
        count: toCount(row.count),
      })),
      pendingCategoryReview: toCount(totals.pending_category_review),
    };
  }

  async payments(principal: Principal, query: PaymentsQuery): Promise<PaymentsSummaryDto> {
    const scope = requireSchoolScope(principal);
    const now = this.now();
    const { timeZone } = this.deps;
    const range = resolveSchoolPeriod(query, now, timeZone);
    const rows = await this.repository().paymentsByStatus(scope, { range, timeZone }, query);
    return { generatedAt: now.toISOString(), timeZone, range, ...summarizePayments(rows) };
  }

  async exams(principal: Principal, query: ExamsQuery): Promise<ExamsSummaryDto> {
    const scope = requireSchoolScope(principal);
    const now = this.now();
    const repository = this.repository();
    const [upcoming, completed] = await Promise.all([
      repository.exams(scope, now, 'upcoming', query, query.limit),
      repository.exams(scope, now, 'completed', query, query.limit),
    ]);
    const toDto = (row: ExamRow): DashboardExamDto => {
      const ended = row.ends_at !== null && row.ends_at.getTime() <= now.getTime();
      const started = row.starts_at.getTime() <= now.getTime();
      return {
        examId: row.id,
        code: row.code,
        title: row.title,
        status: row.status,
        phase: ended ? 'COMPLETED' : started ? 'LIVE' : 'UPCOMING',
        startsAt: row.starts_at.toISOString(),
        endsAt: row.ends_at?.toISOString() ?? null,
        examLevelId: row.exam_level_id,
        levelName: row.level_name,
        categoryId: row.category_id,
        categoryName: row.category_name,
        expectedParticipants: toCount(row.confirmed),
        pendingPayment: toCount(row.pending_payment),
        eligibleStudents: toCount(row.eligible),
      };
    };
    return {
      generatedAt: now.toISOString(),
      upcoming: { total: toCount(upcoming[0]?.total_count), items: upcoming.map(toDto) },
      completed: { total: toCount(completed[0]?.total_count), items: completed.map(toDto) },
    };
  }

  async performance(principal: Principal, query: PerformanceQuery): Promise<PerformanceSummaryDto> {
    const scope = requireSchoolScope(principal);
    const now = this.now();
    const { timeZone } = this.deps;
    const range = resolveSchoolPeriod(query, now, timeZone);
    const rows = await this.repository().performanceByExam(scope, { range, timeZone }, now, query);

    const levels = new Map<
      string,
      { examLevelId: string; levelName: string; sequence: number; exams: number; counts: Counts }
    >();
    let totals = ZERO;
    for (const row of rows) {
      const counts = countsOf(row);
      totals = addCounts(totals, counts);
      const level = levels.get(row.exam_level_id) ?? {
        examLevelId: row.exam_level_id,
        levelName: row.level_name,
        sequence: row.level_sequence,
        exams: 0,
        counts: ZERO,
      };
      levels.set(row.exam_level_id, {
        ...level,
        exams: level.exams + 1,
        counts: addCounts(level.counts, counts),
      });
    }

    return {
      generatedAt: now.toISOString(),
      timeZone,
      range,
      totals: { exams: rows.length, ...withRates(totals) },
      byExam: rows.map((row) => ({
        examId: row.exam_id,
        code: row.code,
        title: row.title,
        startsAt: row.starts_at.toISOString(),
        examLevelId: row.exam_level_id,
        levelName: row.level_name,
        categoryName: row.category_name,
        ...withRates(countsOf(row)),
      })),
      byLevel: [...levels.values()]
        .sort((a, b) => a.sequence - b.sequence)
        .map(({ counts, ...level }) => ({ ...level, ...withRates(counts) })),
    };
  }

  async topPerformers(principal: Principal, query: TopPerformersQuery): Promise<TopPerformersDto> {
    const scope = requireSchoolScope(principal);
    const now = this.now();
    const { timeZone } = this.deps;
    const range = resolveSchoolPeriod(query, now, timeZone);
    const rows = await this.repository().topPerformers(
      scope,
      { range, timeZone },
      now,
      query,
      query.limit,
    );
    return {
      generatedAt: now.toISOString(),
      timeZone,
      range,
      totalStudents: toCount(rows[0]?.total_count),
      items: rows.map((row) => ({
        schoolRank: toCount(row.school_rank),
        studentId: row.student_id,
        studentName: row.full_name,
        grade: row.grade,
        categoryName: row.category_name,
        examId: row.exam_id,
        examTitle: row.exam_title,
        levelName: row.level_name,
        percentage: toPercentage(row.percentage) ?? 0,
        marksObtained: Number(row.marks_obtained),
        totalMarks: Number(row.total_marks),
        outcome: row.outcome,
        examRank: row.exam_rank,
      })),
    };
  }

  async ranking(principal: Principal, query: RankingQuery): Promise<RankingDto> {
    const scope = requireSchoolScope(principal);
    const now = this.now();
    const { timeZone } = this.deps;
    const range = resolveSchoolPeriod(query, now, timeZone);
    const row = await this.repository().ranking(
      scope,
      { range, timeZone },
      now,
      query,
      MIN_RANKING_RESULTS,
    );
    const results = toCount(row?.own_results);
    const rank = row?.own_rank == null ? null : toCount(row.own_rank);
    const status = rankingStatus(results, rank);
    return {
      generatedAt: now.toISOString(),
      timeZone,
      range,
      criteria: {
        metric: 'AVERAGE_BEST_PERCENTAGE',
        description:
          "Mean of each student's best published percentage per exam, for exams that started " +
          'in the period. Active schools only.',
        minimumResults: MIN_RANKING_RESULTS,
        tieRule: 'SHARED_RANK',
      },
      school: {
        status,
        rank: status === 'RANKED' ? rank : null,
        averagePercentage: toPercentage(row?.own_average),
        results,
        passRate: rate(toCount(row?.own_passed), results),
      },
      rankedSchools: toCount(row?.ranked_schools),
      participatingSchools: toCount(row?.participating_schools),
      organizationAveragePercentage: toPercentage(row?.organization_average),
    };
  }
}
