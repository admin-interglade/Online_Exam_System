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
import {
  type Comparison,
  type ExamLevel,
  EXPORT_FORMATS,
  EXPORT_STATUSES,
  QUALIFICATION_STATUSES,
  REPORT_TYPES,
  type ReportExport,
  RESULT_STATUSES,
  type SchoolResultRow,
  type SchoolResultsOptions,
  type SchoolResultsPage,
  type SectionPerformance,
} from '@/types/school-results';

/*
 * Narrowing parsers for School Results and Reports (`{ data }` envelope). A malformed score,
 * status or count is an error, never a silent default: the section shows its error state rather
 * than a misleading figure. `null` averages are kept: they mean "no data" and show as "—".
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function day(value: unknown): string {
  const result = text(value);
  if (!DAY.test(result)) throw new ShapeError();
  return result;
}

const nullableDay = (value: unknown) => (value === null ? null : day(value));

function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

const nullableNumber = (value: unknown) => (value === null ? null : number(value));

function percentage(value: unknown): number {
  const result = number(value);
  if (result < 0 || result > 100) throw new ShapeError();
  return result;
}

function level(value: unknown): ExamLevel {
  const raw = record(value);
  return {
    id: text(raw.id),
    code: text(raw.code),
    name: text(raw.name),
    sequence: count(raw.sequence),
  };
}

function resultRow(value: unknown): SchoolResultRow {
  const raw = record(value);
  const exam = record(raw.exam);
  const score = raw.score === null ? null : record(raw.score);
  return {
    studentId: text(raw.studentId),
    studentName: text(raw.studentName),
    grade: count(raw.grade),
    exam: { id: text(exam.id), code: text(exam.code), title: text(exam.title) },
    examLevel: level(raw.examLevel),
    examDate: nullableDay(raw.examDate),
    score: score
      ? {
          marksObtained: number(score.marksObtained),
          totalMarks: number(score.totalMarks),
          percentage: percentage(score.percentage),
        }
      : null,
    resultStatus: oneOf(raw.resultStatus, RESULT_STATUSES),
    qualificationStatus: oneOf(raw.qualificationStatus, QUALIFICATION_STATUSES),
    nextEligibleLevel: raw.nextEligibleLevel === null ? null : level(raw.nextEligibleLevel),
    publishedAt: nullableText(raw.publishedAt),
  };
}

function comparison(value: unknown): Comparison {
  const raw = record(value);
  return {
    schoolAverage: nullableNumber(raw.schoolAverage),
    overallAverage: nullableNumber(raw.overallAverage),
    difference: nullableNumber(raw.difference),
    schoolStudents: count(raw.schoolStudents),
    overallStudents: count(raw.overallStudents),
    comparison: oneOf(raw.comparison, ['AVAILABLE', 'TOO_FEW_RESULTS'] as const),
  };
}

export function parseResultsOptions(payload: unknown): SchoolResultsOptions {
  return parseEnvelope(payload, 'school results options', (value) => {
    const data = record(value);
    const school = record(data.school);
    const limits = record(data.exportLimits);
    const maxRows = record(limits.maxRows);
    return {
      school: { id: text(school.id), code: nullableText(school.code), name: text(school.name) },
      timeZone: text(data.timeZone),
      today: day(data.today),
      grades: list(data.grades).map(count),
      examLevels: list(data.examLevels).map(level),
      exams: list(data.exams).map((item) => {
        const exam = record(item);
        return {
          id: text(exam.id),
          code: text(exam.code),
          title: text(exam.title),
          examLevelId: text(exam.examLevelId),
          examDate: nullableDay(exam.examDate),
        };
      }),
      exportLimits: {
        maxRows: { XLSX: count(maxRows.XLSX), PDF: count(maxRows.PDF) },
        retentionHours: count(limits.retentionHours),
      },
      minimumComparisonResults: count(data.minimumComparisonResults),
    };
  });
}

export function parseResultsPage(payload: unknown): SchoolResultsPage {
  return parseEnvelope(payload, 'school results', (value) => {
    const data = record(value);
    return { items: list(data.items).map(resultRow), page: pageMeta(data.page) };
  });
}

export function parseSectionPerformance(payload: unknown): SectionPerformance {
  return parseEnvelope(payload, 'section performance', (value) => {
    const data = record(value);
    const exam = record(data.exam);
    return {
      exam: {
        id: text(exam.id),
        code: text(exam.code),
        title: text(exam.title),
        examDate: nullableDay(exam.examDate),
        level: level(exam.level),
      },
      grade: data.grade === null ? null : count(data.grade),
      totals: comparison(data.totals),
      sections: list(data.sections).map((item) => ({
        sectionName: text(record(item).sectionName),
        ...comparison(item),
      })),
      minimumComparisonResults: count(data.minimumComparisonResults),
    };
  });
}

function reportExport(value: unknown): ReportExport {
  const raw = record(value);
  const error = raw.error === null ? null : record(raw.error);
  return {
    id: text(raw.id),
    reportType: oneOf(raw.reportType, REPORT_TYPES),
    format: oneOf(raw.format, EXPORT_FORMATS),
    status: oneOf(raw.status, EXPORT_STATUSES),
    rowCount: raw.rowCount === null ? null : count(raw.rowCount),
    fileName: nullableText(raw.fileName),
    sizeBytes: raw.sizeBytes === null ? null : count(raw.sizeBytes),
    requestedAt: text(raw.requestedAt),
    completedAt: nullableText(raw.completedAt),
    expiresAt: nullableText(raw.expiresAt),
    error: error ? { code: text(error.code), message: text(error.message) } : null,
    downloadAvailable: bool(raw.downloadAvailable),
  };
}

export function parseExport(payload: unknown): ReportExport {
  return parseEnvelope(payload, 'report export', reportExport);
}

export function parseExports(payload: unknown): ReportExport[] {
  return parseEnvelope(payload, 'report exports', (value) => list(value).map(reportExport));
}
