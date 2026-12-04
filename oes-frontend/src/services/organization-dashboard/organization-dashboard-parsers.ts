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
  type Availability,
  type Conversion,
  type ExamParticipation,
  type FunnelStage,
  type FunnelStageId,
  type OrgDashboardFilterId,
  type OrgDashboardOverview,
  type OrgExamPerformance,
  type OrgProctoring,
  type OrgRegistrations,
  type OrgSchoolDashboard,
  type OrgSummary,
  type OrgTopSchools,
  type OrgWidgetId,
  type Participation,
  type ProctoringCounts,
  type StudentStatusCounts,
} from '@/types/organization-dashboard';

/*
 * Narrowing parsers for the Organization Admin dashboard (`{ data }` envelope). A missing or
 * malformed count or rate is an error, never a silent zero: the widget shows its error state
 * instead of a misleading number. Unknown widget and filter ids are dropped.
 */

const WIDGET_IDS: readonly OrgWidgetId[] = [
  'summary',
  'registrations',
  'examPerformance',
  'topSchools',
  'proctoring',
];
const FILTER_IDS: readonly OrgDashboardFilterId[] = [
  'period',
  'schoolId',
  'categoryId',
  'examLevelId',
  'examId',
];
const STAGES: readonly FunnelStageId[] = ['REGISTERED', 'PAID', 'APPEARED', 'QUALIFIED'];
const PAYMENT_GROUPS: readonly PaymentGroup[] = ['PAID', 'PENDING', 'UNSUCCESSFUL', 'REFUNDED'];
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

/** 0–100, or `null` ("nothing to divide by"). */
function rate(value: unknown): number | null {
  if (value === null) return null;
  const result = number(value);
  if (result < 0 || result > 100) throw new ShapeError();
  return result;
}

function availability(value: unknown): Availability {
  const raw = record(value);
  return { available: bool(raw.available), reason: nullableText(raw.reason) };
}

function money(value: unknown): MoneyAmount {
  const raw = record(value);
  return { currency: text(raw.currency), amount: text(raw.amount) };
}

function stamp(data: UnknownRecord) {
  return {
    generatedAt: text(data.generatedAt),
    timeZone: text(data.timeZone),
    range: period(data.range),
  };
}

function statusCounts(raw: UnknownRecord): StudentStatusCounts {
  return {
    total: count(raw.total),
    active: count(raw.active),
    pendingPayment: count(raw.pendingPayment),
    inactive: count(raw.inactive),
  };
}

function conversion(value: unknown): Conversion | null {
  if (value === null) return null;
  const raw = record(value);
  return {
    denominatorStage: oneOf(raw.denominatorStage, STAGES),
    denominator: count(raw.denominator),
    rate: rate(raw.rate),
  };
}

function funnel(value: unknown): FunnelStage[] {
  return list(value).map((item) => {
    const raw = record(item);
    return {
      stage: oneOf(raw.stage, STAGES),
      count: count(raw.count),
      fromPrevious: conversion(raw.fromPrevious),
      fromRegistered: conversion(raw.fromRegistered),
    };
  });
}

function participation(raw: UnknownRecord): Participation {
  return {
    registered: count(raw.registered),
    appeared: count(raw.appeared),
    absent: count(raw.absent),
    resultsPublished: count(raw.resultsPublished),
    resultsPending: count(raw.resultsPending),
    passed: count(raw.passed),
    failed: count(raw.failed),
    participationRate: rate(raw.participationRate),
    passRate: rate(raw.passRate),
  };
}

function examParticipation(value: unknown): ExamParticipation {
  const raw = record(value);
  return {
    examId: text(raw.examId),
    code: text(raw.code),
    title: text(raw.title),
    startsAt: text(raw.startsAt),
    examLevelId: text(raw.examLevelId),
    levelName: text(raw.levelName),
    categoryName: text(raw.categoryName),
    ...participation(raw),
  };
}

function proctoringCounts(value: unknown): ProctoringCounts {
  const raw = record(value);
  const reviews = record(raw.reviews);
  return {
    incidents: count(raw.incidents),
    bySeverity: list(raw.bySeverity).map((item) => {
      const row = record(item);
      return { severity: text(row.severity), count: count(row.count) };
    }),
    attemptsWithIncidents: count(raw.attemptsWithIncidents),
    reviews: {
      total: count(reviews.total),
      byStatus: list(reviews.byStatus).map((item) => {
        const row = record(item);
        return { status: text(row.status), count: count(row.count) };
      }),
      pending: count(reviews.pending),
      reviewed: count(reviews.reviewed),
    },
  };
}

export function parseOrgOverview(payload: unknown): OrgDashboardOverview {
  return parseEnvelope(payload, 'organization dashboard overview', (value) => {
    const data = record(value);
    const organization = record(data.organization);
    const widgets = record(data.widgets);
    const known: OrgDashboardOverview['widgets'] = {};
    for (const id of WIDGET_IDS) {
      if (widgets[id] === undefined) continue;
      const raw = record(widgets[id]);
      known[id] = {
        ...availability(raw),
        filters: list(raw.filters).filter((filter): filter is OrgDashboardFilterId =>
          FILTER_IDS.includes(filter as OrgDashboardFilterId),
        ),
      };
    }
    const options = record(data.filterOptions);
    const filters = record(data.filters);
    return {
      generatedAt: text(data.generatedAt),
      organization: {
        id: text(organization.id),
        code: text(organization.code),
        name: text(organization.name),
      },
      timeZone: text(data.timeZone),
      today: day(data.today),
      defaultPeriod: period(data.defaultPeriod),
      maxRangeDays: count(data.maxRangeDays),
      widgets: known,
      filters: { examCycle: availability(filters.examCycle) },
      filterOptions: {
        schools: list(options.schools).map((item) => {
          const raw = record(item);
          return {
            id: text(raw.id),
            code: nullableText(raw.code),
            name: text(raw.name),
            isActive: bool(raw.isActive),
          };
        }),
        categories: list(options.categories).map((item) => {
          const raw = record(item);
          return { id: text(raw.id), name: text(raw.name), isActive: bool(raw.isActive) };
        }),
        examLevels: list(options.examLevels).map((item) => {
          const raw = record(item);
          return {
            id: text(raw.id),
            name: text(raw.name),
            sequence: count(raw.sequence),
            isActive: bool(raw.isActive),
          };
        }),
        exams: list(options.exams).map((item) => {
          const raw = record(item);
          return {
            id: text(raw.id),
            code: text(raw.code),
            title: text(raw.title),
            examLevelId: text(raw.examLevelId),
            categoryId: text(raw.categoryId),
            startsAt: nullableText(raw.startsAt),
          };
        }),
      },
    };
  });
}

export function parseOrgSummary(payload: unknown): OrgSummary {
  return parseEnvelope(payload, 'organization summary', (value) => {
    const data = record(value);
    const schools = record(data.schools);
    const students = record(data.students);
    return {
      generatedAt: text(data.generatedAt),
      schools: {
        total: count(schools.total),
        active: count(schools.active),
        inactive: count(schools.inactive),
      },
      students: {
        ...statusCounts(students),
        byStatus: list(students.byStatus).map((item) => {
          const row = record(item);
          return { status: text(row.status), count: count(row.count) };
        }),
        atUnlistedSchool: count(students.atUnlistedSchool),
      },
      bySchool: list(data.bySchool).map((item) => {
        const row = record(item);
        return {
          schoolId: text(row.schoolId),
          code: nullableText(row.code),
          name: text(row.name),
          isActive: bool(row.isActive),
          ...statusCounts(row),
        };
      }),
    };
  });
}

export function parseOrgRegistrations(payload: unknown): OrgRegistrations {
  return parseEnvelope(payload, 'organization registrations', (value) => {
    const data = record(value);
    const trend = record(data.trend);
    return {
      ...stamp(data),
      funnel: funnel(data.funnel),
      trend: {
        granularity: oneOf(trend.granularity, ['DAY', 'WEEK'] as const),
        points: list(trend.points).map((item) => {
          const row = record(item);
          return {
            periodStart: day(row.periodStart),
            registered: count(row.registered),
            paid: count(row.paid),
          };
        }),
      },
    };
  });
}

export function parseOrgExamPerformance(payload: unknown): OrgExamPerformance {
  return parseEnvelope(payload, 'organization exam performance', (value) => {
    const data = record(value);
    const totals = record(data.totals);
    return {
      ...stamp(data),
      totals: { exams: count(totals.exams), ...participation(totals) },
      byLevel: list(data.byLevel).map((item) => {
        const row = record(item);
        return {
          examLevelId: text(row.examLevelId),
          levelName: text(row.levelName),
          sequence: count(row.sequence),
          exams: count(row.exams),
          ...participation(row),
        };
      }),
      byExam: list(data.byExam).map(examParticipation),
      bySchool: list(data.bySchool).map((item) => {
        const row = record(item);
        return {
          schoolId: text(row.schoolId),
          code: nullableText(row.code),
          name: text(row.name),
          ...participation(row),
        };
      }),
    };
  });
}

export function parseOrgTopSchools(payload: unknown): OrgTopSchools {
  return parseEnvelope(payload, 'organization top schools', (value) => {
    const data = record(value);
    const criteria = record(data.criteria);
    const minimum = record(criteria.minimum);
    const average = data.organizationAveragePercentage;
    return {
      ...stamp(data),
      criteria: {
        metric: oneOf(criteria.metric, ['performance', 'participation'] as const),
        description: text(criteria.description),
        minimum: {
          field: oneOf(minimum.field, ['results', 'registered'] as const),
          value: count(minimum.value),
        },
        tieRule: text(criteria.tieRule),
        displayOrder: text(criteria.displayOrder),
      },
      rankedSchools: count(data.rankedSchools),
      participatingSchools: count(data.participatingSchools),
      organizationAveragePercentage: rate(average ?? null),
      items: list(data.items).map((item) => {
        const row = record(item);
        return {
          rank: count(row.rank),
          schoolId: text(row.schoolId),
          code: nullableText(row.code),
          name: text(row.name),
          totalStudents: count(row.totalStudents),
          registered: count(row.registered),
          appeared: count(row.appeared),
          participationRate: rate(row.participationRate),
          results: count(row.results),
          averagePercentage: rate(row.averagePercentage),
          passRate: rate(row.passRate),
        };
      }),
    };
  });
}

export function parseOrgProctoring(payload: unknown): OrgProctoring {
  return parseEnvelope(payload, 'organization proctoring', (value) => {
    const data = record(value);
    return {
      ...stamp(data),
      totals: proctoringCounts(data.totals),
      byEventType: list(data.byEventType).map((item) => {
        const row = record(item);
        return { eventType: text(row.eventType), incidents: count(row.incidents) };
      }),
      bySchool: list(data.bySchool).map((item) => {
        const row = record(item);
        return {
          schoolId: text(row.schoolId),
          code: nullableText(row.code),
          name: text(row.name),
          incidents: count(row.incidents),
          critical: count(row.critical),
          attemptsWithIncidents: count(row.attemptsWithIncidents),
          pendingReviews: count(row.pendingReviews),
        };
      }),
    };
  });
}

export function parseOrgSchoolDashboard(payload: unknown): OrgSchoolDashboard {
  return parseEnvelope(payload, 'school dashboard', (value) => {
    const data = record(value);
    const school = record(data.school);
    const payments = record(data.payments);
    const performance = record(data.performance);
    const totals = record(performance.totals);
    return {
      ...stamp(data),
      school: {
        id: text(school.id),
        code: nullableText(school.code),
        name: text(school.name),
        city: nullableText(school.city),
        isActive: bool(school.isActive),
      },
      students: statusCounts(record(data.students)),
      registrations: { funnel: funnel(record(data.registrations).funnel) },
      payments: {
        total: count(payments.total),
        byStatus: list(payments.byStatus).map((item) => {
          const row = record(item);
          return {
            status: text(row.status),
            group: oneOf(row.group, PAYMENT_GROUPS),
            count: count(row.count),
            amounts: list(row.amounts).map(money),
          };
        }),
        byGroup: list(payments.byGroup).map((item) => {
          const row = record(item);
          return {
            group: oneOf(row.group, PAYMENT_GROUPS),
            statuses: list(row.statuses).map(text),
            count: count(row.count),
            amounts: list(row.amounts).map(money),
          };
        }),
      },
      performance: {
        totals: { exams: count(totals.exams), ...participation(totals) },
        averagePercentage: rate(performance.averagePercentage ?? null),
        byExam: list(performance.byExam).map(examParticipation),
      },
      proctoring: proctoringCounts(data.proctoring),
    };
  });
}
