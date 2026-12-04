import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, type PageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Database } from '../../database/schema.js';
import { todayInTimeZone } from '../auth/index.js';

import {
  type ResultRecordFilters,
  type ResultRecordRow,
  SchoolResultsRepository,
} from './school-results.repository.js';
import {
  compare,
  EXPORT_FORMATS,
  EXPORT_MAX_ROWS,
  EXPORT_RETENTION_HOURS,
  MIN_COMPARISON_OTHERS,
  QUALIFICATION_STATUSES,
  qualificationStatus,
  REPORT_TYPES,
  RESULT_STATUSES,
  resultStatus,
  type SchoolScope,
} from './school-results.rules.js';
import type {
  OptionsDto,
  QualifiedFilters,
  QualifiedQuery,
  ResultRowDto,
  ResultsFilters,
  ResultSortField,
  ResultsQuery,
  SectionPerformanceDto,
  SectionPerformanceQuery,
} from './school-results.schemas.js';

export interface SchoolResultsDeps {
  readonly db: Kysely<Database>;
  /** The organization's reporting time zone (exam dates). */
  readonly timeZone: string;
  readonly now?: () => Date;
}

export type SortSpec = readonly { field: ResultSortField; direction: 'asc' | 'desc' }[];

export const DEFAULT_SORT: SortSpec = [
  { field: 'examDate', direction: 'desc' },
  { field: 'studentName', direction: 'asc' },
];

const QUALIFIED_SORT: SortSpec = [
  { field: 'examDate', direction: 'desc' },
  { field: 'score', direction: 'desc' },
  { field: 'studentName', direction: 'asc' },
];

const toNumber = (value: string | null): number | null => (value === null ? null : Number(value));

export function toResultRow(row: ResultRecordRow): ResultRowDto {
  const published = row.status === 'PUBLISHED';
  const qualification = qualificationStatus(row.status, row.outcome);
  return {
    studentId: row.student_id,
    studentName: row.full_name,
    grade: row.grade,
    exam: { id: row.exam_id, code: row.exam_code, title: row.exam_title },
    examLevel: {
      id: row.level_id,
      code: row.level_code,
      name: row.level_name,
      sequence: row.level_sequence,
    },
    examDate: row.exam_date,
    score: published
      ? {
          marksObtained: Number(row.marks_obtained),
          totalMarks: Number(row.total_marks),
          percentage: Number(row.percentage),
        }
      : null,
    resultStatus: resultStatus(row.status, row.outcome),
    qualificationStatus: qualification,
    nextEligibleLevel:
      qualification === 'QUALIFIED' &&
      row.next_id &&
      row.next_code &&
      row.next_name &&
      row.next_sequence !== null
        ? { id: row.next_id, code: row.next_code, name: row.next_name, sequence: row.next_sequence }
        : null,
    publishedAt: published ? (row.published_at?.toISOString() ?? null) : null,
  };
}

/**
 * School Results and Reports for School Admins (ADR 0014): results of record per student and
 * exam, section averages against the organization's, and students qualified for the next level.
 * Every method takes the caller's `SchoolScope` (from the session) and never a school id.
 */
export class SchoolResultsService {
  constructor(private readonly deps: SchoolResultsDeps) {}

  private repository() {
    return new SchoolResultsRepository(this.deps.db);
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  async options(scope: SchoolScope): Promise<OptionsDto> {
    const repository = this.repository();
    const [school, grades, levels, exams] = await Promise.all([
      repository.school(scope),
      repository.grades(scope),
      repository.levels(scope.organizationId),
      repository.examsWithResults(scope, this.deps.timeZone),
    ]);
    if (!school) throw AppError.notFound('school');
    return {
      school,
      timeZone: this.deps.timeZone,
      today: todayInTimeZone(this.now(), this.deps.timeZone),
      grades,
      examLevels: levels.map((level) => ({
        id: level.id,
        code: level.code,
        name: level.name,
        sequence: level.sequence,
      })),
      exams: exams.map((exam) => ({
        id: exam.id,
        code: exam.code,
        title: exam.title,
        examLevelId: exam.exam_level_id,
        examDate: exam.exam_date,
      })),
      resultStatuses: [...RESULT_STATUSES],
      qualificationStatuses: [...QUALIFICATION_STATUSES],
      reportTypes: [...REPORT_TYPES],
      exportFormats: [...EXPORT_FORMATS],
      exportLimits: { maxRows: { ...EXPORT_MAX_ROWS }, retentionHours: EXPORT_RETENTION_HOURS },
      minimumComparisonResults: MIN_COMPARISON_OTHERS,
    };
  }

  async results(
    scope: SchoolScope,
    query: ResultsQuery,
  ): Promise<{ items: ResultRowDto[]; page: PageMeta }> {
    return this.page(scope, resultFilters(query), query.sort, query);
  }

  async qualified(
    scope: SchoolScope,
    query: QualifiedQuery,
  ): Promise<{ items: ResultRowDto[]; page: PageMeta }> {
    return this.page(scope, qualifiedFilters(query), QUALIFIED_SORT, query);
  }

  /**
   * Up to `limit` rows for an export, plus whether more matched. The caller fails the export
   * when `truncated` (an export never silently drops rows).
   */
  async exportRows(
    scope: SchoolScope,
    kind: 'RESULTS' | 'QUALIFIED_STUDENTS',
    filters: ResultsFilters | QualifiedFilters,
    sort: SortSpec | undefined,
    limit: number,
  ): Promise<{ rows: ResultRowDto[]; total: number }> {
    const recordFilters =
      kind === 'RESULTS' ? resultFilters(filters) : qualifiedFilters(filters as QualifiedFilters);
    const repository = this.repository();
    const total = await repository.countRecords(scope, this.deps.timeZone, recordFilters);
    if (total > limit) return { rows: [], total };
    const rows = await repository.records(
      scope,
      this.deps.timeZone,
      recordFilters,
      sort ?? (kind === 'RESULTS' ? DEFAULT_SORT : QUALIFIED_SORT),
      { limit, offset: 0 },
    );
    return { rows: rows.map(toResultRow), total };
  }

  async sectionPerformance(
    scope: SchoolScope,
    query: SectionPerformanceQuery,
  ): Promise<SectionPerformanceDto> {
    const repository = this.repository();
    const exam = await repository.exam(scope.organizationId, query.examId, this.deps.timeZone);
    if (!exam) throw AppError.notFound('exam');
    const rows = await repository.comparison(scope, query.examId, query.grade);
    const line = (row: (typeof rows)[number] | undefined) =>
      compare({
        schoolAverage: toNumber(row?.school_avg ?? null),
        overallAverage: toNumber(row?.overall_avg ?? null),
        schoolStudents: Number(row?.school_students ?? 0),
        overallStudents: Number(row?.overall_students ?? 0),
      });
    return {
      exam: {
        id: exam.id,
        code: exam.code,
        title: exam.title,
        examDate: exam.exam_date,
        level: {
          id: exam.level_id,
          code: exam.level_code,
          name: exam.level_name,
          sequence: exam.level_sequence,
        },
      },
      grade: query.grade ?? null,
      unit: 'PERCENTAGE',
      totals: line(rows.find((row) => row.section === null)),
      sections: rows
        .filter((row): row is typeof row & { section: string } => row.section !== null)
        .map((row) => ({ sectionName: row.section, ...line(row) })),
      minimumComparisonResults: MIN_COMPARISON_OTHERS,
    };
  }

  private async page(
    scope: SchoolScope,
    filters: ResultRecordFilters,
    sort: SortSpec,
    query: { page: number; pageSize: number },
  ) {
    const repository = this.repository();
    const [rows, total] = await Promise.all([
      repository.records(scope, this.deps.timeZone, filters, sort, toLimitOffset(query)),
      repository.countRecords(scope, this.deps.timeZone, filters),
    ]);
    return { items: rows.map(toResultRow), page: buildPageMeta(query, total) };
  }
}

function resultFilters(filters: ResultsFilters): ResultRecordFilters {
  return {
    examId: filters.examId,
    examLevelId: filters.examLevelId,
    grade: filters.grade,
    from: filters.from,
    to: filters.to,
    resultStatus: filters.resultStatus,
    qualificationStatus: filters.qualificationStatus,
  };
}

/** Qualified view: only exams with a higher level to progress to. */
function qualifiedFilters(filters: QualifiedFilters): ResultRecordFilters {
  return {
    examId: filters.examId,
    examLevelId: filters.examLevelId,
    grade: filters.grade,
    from: filters.from,
    to: filters.to,
    qualificationStatus: filters.qualificationStatus,
    progressionOnly: true,
  };
}
