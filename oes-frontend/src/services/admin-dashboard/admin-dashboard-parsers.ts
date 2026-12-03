import { ApiError } from '@/services/api/api-error';
import {
  type DashboardExam,
  type DashboardOverview,
  type DashboardWidgetId,
  type ExamsSummary,
  type MoneyAmount,
  type PaymentGroup,
  type PaymentsSummary,
  type PeriodCounts,
  type ProctoringSummary,
  type RegistrationsSummary,
  type ReportingPeriod,
  type StatusCount,
  type StudentsSummary,
  type WidgetAvailability,
} from '@/types/admin-dashboard';

/*
 * Narrowing parsers for the Portal Admin dashboard. Responses use the `{ data }` envelope. A
 * missing or malformed COUNT is an error, never a silent zero: the widget shows its error state
 * instead of a misleading number. Unknown list entries are dropped.
 */

type UnknownRecord = Record<string, unknown>;

const WIDGET_IDS: readonly DashboardWidgetId[] = [
  'students',
  'registrations',
  'payments',
  'exams',
  'proctoring',
  'bulkUploads',
  'systemAlerts',
];
const PAYMENT_GROUPS: readonly PaymentGroup[] = ['PAID', 'PENDING', 'UNSUCCESSFUL', 'REFUNDED'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

class ShapeError extends Error {}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown): UnknownRecord {
  if (!isRecord(value)) throw new ShapeError();
  return value;
}

function text(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') throw new ShapeError();
  return value;
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new ShapeError();
  return value;
}

function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new ShapeError();
  return value;
}

function day(value: unknown): string {
  const result = text(value);
  if (!DAY.test(result)) throw new ShapeError();
  return result;
}

function period(value: unknown): ReportingPeriod {
  const raw = record(value);
  return { from: day(raw.from), to: day(raw.to) };
}

function list<T>(value: unknown, readItem: (raw: unknown) => T): T[] {
  if (!Array.isArray(value)) throw new ShapeError();
  return value.map(readItem);
}

function statusCount(value: unknown): StatusCount {
  const raw = record(value);
  return { status: text(raw.status), count: count(raw.count) };
}

function money(value: unknown): MoneyAmount {
  const raw = record(value);
  return { currency: text(raw.currency), amount: text(raw.amount) };
}

function paymentGroup(value: unknown): PaymentGroup {
  const group = PAYMENT_GROUPS.find((item) => item === value);
  if (!group) throw new ShapeError();
  return group;
}

function periodCounts(value: unknown): PeriodCounts {
  const raw = record(value);
  return {
    today: count(raw.today),
    currentWeek: count(raw.currentWeek),
    inRange: count(raw.inRange),
  };
}

/** Unwraps `{ data }` and runs `read`; any shape problem becomes an ApiError. */
function parse<T>(payload: unknown, what: string, read: (data: UnknownRecord) => T): T {
  try {
    return read(record(record(payload).data));
  } catch (error) {
    if (error instanceof ShapeError) {
      throw new ApiError('unknown', { cause: `Unexpected ${what} response shape` });
    }
    throw error;
  }
}

function availability(value: unknown): WidgetAvailability {
  const raw = record(value);
  return {
    available: bool(raw.available),
    reason: optionalText(raw.reason),
    supportsDateRange: bool(raw.supportsDateRange),
  };
}

export function parseDashboardOverview(payload: unknown): DashboardOverview {
  return parse(payload, 'dashboard overview', (data) => {
    const widgets = record(data.widgets);
    const known: DashboardOverview['widgets'] = {};
    for (const id of WIDGET_IDS) {
      if (widgets[id] !== undefined) known[id] = availability(widgets[id]);
    }
    return {
      generatedAt: text(data.generatedAt),
      timeZone: text(data.timeZone),
      today: period(data.today),
      currentWeek: period(data.currentWeek),
      maxRangeDays: count(data.maxRangeDays),
      widgets: known,
    };
  });
}

export function parseStudentsSummary(payload: unknown): StudentsSummary {
  return parse(payload, 'students summary', (data) => {
    const schools = record(data.schools);
    const students = record(data.students);
    const bySchool = record(data.bySchool);
    return {
      generatedAt: text(data.generatedAt),
      schools: { total: count(schools.total), active: count(schools.active) },
      students: {
        total: count(students.total),
        pendingCategoryReview: count(students.pendingCategoryReview),
        atUnlistedSchool: count(students.atUnlistedSchool),
        byAccountStatus: list(students.byAccountStatus, statusCount),
      },
      byCategory: list(data.byCategory, (value) => {
        const raw = record(value);
        return {
          categoryId: text(raw.categoryId),
          code: text(raw.code),
          name: text(raw.name),
          isActive: bool(raw.isActive),
          count: count(raw.count),
        };
      }),
      bySchool: {
        items: list(bySchool.items, (value) => {
          const raw = record(value);
          return {
            schoolId: text(raw.schoolId),
            name: text(raw.name),
            city: optionalText(raw.city),
            isActive: bool(raw.isActive),
            count: count(raw.count),
          };
        }),
        remainingSchools: count(bySchool.remainingSchools),
        remainingStudents: count(bySchool.remainingStudents),
      },
    };
  });
}

export function parseRegistrationsSummary(payload: unknown): RegistrationsSummary {
  return parse(payload, 'registrations summary', (data) => {
    const exams = record(data.examRegistrations);
    return {
      generatedAt: text(data.generatedAt),
      timeZone: text(data.timeZone),
      today: period(data.today),
      currentWeek: period(data.currentWeek),
      range: period(data.range),
      studentRegistrations: periodCounts(data.studentRegistrations),
      examRegistrations: {
        ...periodCounts(exams),
        inRangeByStatus: list(exams.inRangeByStatus, statusCount),
      },
      daily: list(data.daily, (value) => {
        const raw = record(value);
        return {
          date: day(raw.date),
          studentRegistrations: count(raw.studentRegistrations),
          examRegistrations: count(raw.examRegistrations),
        };
      }),
    };
  });
}

export function parsePaymentsSummary(payload: unknown): PaymentsSummary {
  return parse(payload, 'payments summary', (data) => ({
    generatedAt: text(data.generatedAt),
    timeZone: text(data.timeZone),
    range: period(data.range),
    total: count(data.total),
    byStatus: list(data.byStatus, (value) => {
      const raw = record(value);
      return {
        status: text(raw.status),
        group: paymentGroup(raw.group),
        count: count(raw.count),
        amounts: list(raw.amounts, money),
      };
    }),
    byGroup: list(data.byGroup, (value) => {
      const raw = record(value);
      return {
        group: paymentGroup(raw.group),
        statuses: list(raw.statuses, text),
        count: count(raw.count),
        amounts: list(raw.amounts, money),
      };
    }),
  }));
}

function exam(value: unknown): DashboardExam {
  const raw = record(value);
  const attempts = record(raw.attempts);
  return {
    id: text(raw.id),
    code: text(raw.code),
    title: text(raw.title),
    status: text(raw.status),
    startsAt: text(raw.startsAt),
    endsAt: optionalText(raw.endsAt),
    durationMinutes: count(raw.durationMinutes),
    categoryName: text(raw.categoryName),
    levelName: text(raw.levelName),
    confirmedRegistrations: count(raw.confirmedRegistrations),
    attempts: {
      total: count(attempts.total),
      inProgress: count(attempts.inProgress),
      submitted: count(attempts.submitted),
      abandoned: count(attempts.abandoned),
      disqualified: count(attempts.disqualified),
    },
  };
}

export function parseExamsSummary(payload: unknown): ExamsSummary {
  return parse(payload, 'exams summary', (data) => {
    const live = record(data.live);
    const upcoming = record(data.upcoming);
    return {
      generatedAt: text(data.generatedAt),
      live: { total: count(live.total), items: list(live.items, exam) },
      upcoming: { total: count(upcoming.total), items: list(upcoming.items, exam) },
    };
  });
}

export function parseProctoringSummary(payload: unknown): ProctoringSummary {
  return parse(payload, 'proctoring summary', (data) => ({
    generatedAt: text(data.generatedAt),
    pendingReview: count(data.pendingReview),
    attemptsAffected: count(data.attemptsAffected),
    examsAffected: count(data.examsAffected),
    oldestPendingAt: optionalText(data.oldestPendingAt),
  }));
}
