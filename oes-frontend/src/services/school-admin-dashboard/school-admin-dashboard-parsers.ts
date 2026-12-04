import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  parseEnvelope,
  record,
  ShapeError,
  text,
  type UnknownRecord,
} from '@/services/api/response-narrowing';
import { type MoneyAmount, type PaymentGroup, type ReportingPeriod } from '@/types/admin-dashboard';
import {
  type FilterOption,
  type PerformanceCounts,
  type SchoolDashboardExam,
  type SchoolDashboardFilterId,
  type SchoolDashboardOverview,
  type SchoolExamsSummary,
  type SchoolPaymentsSummary,
  type SchoolPerformanceSummary,
  type SchoolRanking,
  type SchoolStudentsSummary,
  type SchoolTopPerformers,
  type SchoolWidgetAvailability,
  type SchoolWidgetId,
} from '@/types/school-admin-dashboard';

/*
 * Narrowing parsers for the School Admin dashboard (`{ data }` envelope). A missing or malformed
 * count or rate is an error, never a silent zero: the widget shows its error state instead of a
 * misleading number. Unknown filter ids are dropped (so a newer backend never breaks the page).
 */

const WIDGET_IDS: readonly SchoolWidgetId[] = [
  'students',
  'payments',
  'exams',
  'performance',
  'topPerformers',
  'ranking',
  'bulkUploads',
];
const FILTER_IDS: readonly SchoolDashboardFilterId[] = [
  'period',
  'grade',
  'categoryId',
  'examLevelId',
  'examId',
];
const PAYMENT_GROUPS: readonly PaymentGroup[] = ['PAID', 'PENDING', 'UNSUCCESSFUL', 'REFUNDED'];
const PHASES = ['UPCOMING', 'LIVE', 'COMPLETED'] as const;
const RANKING_STATUSES = ['RANKED', 'NO_RESULTS', 'TOO_FEW_RESULTS'] as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function day(value: unknown): string {
  const result = text(value);
  if (!DAY.test(result)) throw new ShapeError();
  return result;
}

function period(value: unknown): ReportingPeriod {
  const raw = record(value);
  return { from: day(raw.from), to: day(raw.to) };
}

function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

function nullableInt(value: unknown): number | null {
  return value === null || value === undefined ? null : count(value);
}

/** 0–100, or `null` ("nothing to divide by"). */
function percentage(value: unknown): number | null {
  if (value === null) return null;
  const result = number(value);
  if (result < 0 || result > 100) throw new ShapeError();
  return result;
}

function requiredPercentage(value: unknown): number {
  const result = percentage(value);
  if (result === null) throw new ShapeError();
  return result;
}

function money(value: unknown): MoneyAmount {
  const raw = record(value);
  return { currency: text(raw.currency), amount: text(raw.amount) };
}

function option(value: unknown): FilterOption {
  const raw = record(value);
  return { id: text(raw.id), name: text(raw.name), isActive: bool(raw.isActive) };
}

function availability(value: unknown): SchoolWidgetAvailability {
  const raw = record(value);
  return {
    available: bool(raw.available),
    reason: nullableText(raw.reason),
    filters: list(raw.filters).filter((id): id is SchoolDashboardFilterId =>
      FILTER_IDS.includes(id as SchoolDashboardFilterId),
    ),
  };
}

export function parseSchoolOverview(payload: unknown): SchoolDashboardOverview {
  return parseEnvelope(payload, 'school dashboard overview', (value) => {
    const data = record(value);
    const school = record(data.school);
    const widgets = record(data.widgets);
    const known: SchoolDashboardOverview['widgets'] = {};
    for (const id of WIDGET_IDS) {
      if (widgets[id] !== undefined) known[id] = availability(widgets[id]);
    }
    const options = record(data.filterOptions);
    return {
      generatedAt: text(data.generatedAt),
      school: {
        id: text(school.id),
        code: nullableText(school.code),
        name: text(school.name),
        city: nullableText(school.city),
      },
      timeZone: text(data.timeZone),
      today: day(data.today),
      defaultPeriod: period(data.defaultPeriod),
      maxRangeDays: count(data.maxRangeDays),
      widgets: known,
      filterOptions: {
        grades: list(options.grades).map(count),
        categories: list(options.categories).map(option),
        examLevels: list(options.examLevels).map((raw) => ({
          ...option(raw),
          sequence: count(record(raw).sequence),
        })),
        exams: list(options.exams).map((raw) => {
          const exam = record(raw);
          return {
            id: text(exam.id),
            code: text(exam.code),
            title: text(exam.title),
            examLevelId: text(exam.examLevelId),
            categoryId: text(exam.categoryId),
            startsAt: nullableText(exam.startsAt),
          };
        }),
      },
    };
  });
}

export function parseSchoolStudents(payload: unknown): SchoolStudentsSummary {
  return parseEnvelope(payload, 'school students summary', (value) => {
    const data = record(value);
    return {
      generatedAt: text(data.generatedAt),
      total: count(data.total),
      byAccountStatus: list(data.byAccountStatus).map((raw) => {
        const row = record(raw);
        return { status: text(row.status), count: count(row.count) };
      }),
      byGrade: list(data.byGrade).map((raw) => {
        const row = record(raw);
        return { grade: count(row.grade), count: count(row.count) };
      }),
      byCategory: list(data.byCategory).map((raw) => {
        const row = record(raw);
        return {
          categoryId: text(row.categoryId),
          code: text(row.code),
          name: text(row.name),
          isActive: bool(row.isActive),
          count: count(row.count),
        };
      }),
      pendingCategoryReview: count(data.pendingCategoryReview),
    };
  });
}

export function parseSchoolPayments(payload: unknown): SchoolPaymentsSummary {
  return parseEnvelope(payload, 'school payments summary', (value) => {
    const data = record(value);
    return {
      generatedAt: text(data.generatedAt),
      timeZone: text(data.timeZone),
      range: period(data.range),
      total: count(data.total),
      byStatus: list(data.byStatus).map((raw) => {
        const row = record(raw);
        return {
          status: text(row.status),
          group: oneOf(row.group, PAYMENT_GROUPS),
          count: count(row.count),
          amounts: list(row.amounts).map(money),
        };
      }),
      byGroup: list(data.byGroup).map((raw) => {
        const row = record(raw);
        return {
          group: oneOf(row.group, PAYMENT_GROUPS),
          statuses: list(row.statuses).map(text),
          count: count(row.count),
          amounts: list(row.amounts).map(money),
        };
      }),
    };
  });
}

function exam(value: unknown): SchoolDashboardExam {
  const raw = record(value);
  return {
    examId: text(raw.examId),
    code: text(raw.code),
    title: text(raw.title),
    status: text(raw.status),
    phase: oneOf(raw.phase, PHASES),
    startsAt: text(raw.startsAt),
    endsAt: nullableText(raw.endsAt),
    examLevelId: text(raw.examLevelId),
    levelName: text(raw.levelName),
    categoryId: text(raw.categoryId),
    categoryName: text(raw.categoryName),
    expectedParticipants: count(raw.expectedParticipants),
    pendingPayment: count(raw.pendingPayment),
    eligibleStudents: count(raw.eligibleStudents),
  };
}

function examList(value: unknown) {
  const raw = record(value);
  return { total: count(raw.total), items: list(raw.items).map(exam) };
}

export function parseSchoolExams(payload: unknown): SchoolExamsSummary {
  return parseEnvelope(payload, 'school exams summary', (value) => {
    const data = record(value);
    return {
      generatedAt: text(data.generatedAt),
      upcoming: examList(data.upcoming),
      completed: examList(data.completed),
    };
  });
}

function performanceCounts(raw: UnknownRecord): PerformanceCounts {
  return {
    registered: count(raw.registered),
    attended: count(raw.attended),
    attendanceRate: percentage(raw.attendanceRate),
    resultsPublished: count(raw.resultsPublished),
    passed: count(raw.passed),
    passRate: percentage(raw.passRate),
  };
}

export function parseSchoolPerformance(payload: unknown): SchoolPerformanceSummary {
  return parseEnvelope(payload, 'school performance summary', (value) => {
    const data = record(value);
    const totals = record(data.totals);
    return {
      generatedAt: text(data.generatedAt),
      timeZone: text(data.timeZone),
      range: period(data.range),
      totals: { exams: count(totals.exams), ...performanceCounts(totals) },
      byExam: list(data.byExam).map((raw) => {
        const row = record(raw);
        return {
          examId: text(row.examId),
          code: text(row.code),
          title: text(row.title),
          startsAt: text(row.startsAt),
          examLevelId: text(row.examLevelId),
          levelName: text(row.levelName),
          categoryName: text(row.categoryName),
          ...performanceCounts(row),
        };
      }),
      byLevel: list(data.byLevel).map((raw) => {
        const row = record(raw);
        return {
          examLevelId: text(row.examLevelId),
          levelName: text(row.levelName),
          sequence: count(row.sequence),
          exams: count(row.exams),
          ...performanceCounts(row),
        };
      }),
    };
  });
}

export function parseSchoolTopPerformers(payload: unknown): SchoolTopPerformers {
  return parseEnvelope(payload, 'school top performers', (value) => {
    const data = record(value);
    return {
      generatedAt: text(data.generatedAt),
      timeZone: text(data.timeZone),
      range: period(data.range),
      totalStudents: count(data.totalStudents),
      items: list(data.items).map((raw) => {
        const row = record(raw);
        return {
          schoolRank: count(row.schoolRank),
          studentId: text(row.studentId),
          studentName: text(row.studentName),
          grade: count(row.grade),
          categoryName: nullableText(row.categoryName),
          examId: text(row.examId),
          examTitle: text(row.examTitle),
          levelName: text(row.levelName),
          percentage: requiredPercentage(row.percentage),
          marksObtained: number(row.marksObtained),
          totalMarks: number(row.totalMarks),
          outcome: text(row.outcome),
          examRank: nullableInt(row.examRank),
        };
      }),
    };
  });
}

export function parseSchoolRanking(payload: unknown): SchoolRanking {
  return parseEnvelope(payload, 'school ranking', (value) => {
    const data = record(value);
    const criteria = record(data.criteria);
    const school = record(data.school);
    return {
      generatedAt: text(data.generatedAt),
      timeZone: text(data.timeZone),
      range: period(data.range),
      criteria: {
        metric: text(criteria.metric),
        description: text(criteria.description),
        minimumResults: count(criteria.minimumResults),
        tieRule: text(criteria.tieRule),
      },
      school: {
        status: oneOf(school.status, RANKING_STATUSES),
        rank: nullableInt(school.rank),
        averagePercentage: percentage(school.averagePercentage),
        results: count(school.results),
        passRate: percentage(school.passRate),
      },
      rankedSchools: count(data.rankedSchools),
      participatingSchools: count(data.participatingSchools),
      organizationAveragePercentage: percentage(data.organizationAveragePercentage),
    };
  });
}
