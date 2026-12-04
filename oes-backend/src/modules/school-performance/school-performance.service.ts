import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta } from '../../common/http/pagination.js';
import type { Database } from '../../database/schema.js';
import { currentPeriods, MAX_PERIOD_DAYS, type ReportingPeriod } from '../admin-dashboard/index.js';
import type { OrganizationScope } from '../organization-dashboard/index.js';
import {
  defaultPeriod,
  rate,
  resolveDashboardPeriod,
  toPercentage,
} from '../school-admin-dashboard/index.js';

import {
  type Filters,
  type PeriodFilter,
  type SchoolFiguresRow,
  SchoolPerformanceRepository,
  type SectionRow,
} from './school-performance.repository.js';
import {
  type LevelRef,
  MAX_COMPARE,
  type Metric,
  METRIC_DEFINITIONS,
  METRIC_LABELS,
  METRICS,
  metricValue,
  MIN_COMPARE,
  nextLevel,
  type RankedSchool,
  rankSchools,
  round2,
  type SchoolFigures,
} from './school-performance.rules.js';
import type {
  ComparisonDto,
  ComparisonQuery,
  OptionsDto,
  PerformanceFilters,
  RankingsDto,
  RankingsQuery,
  SchoolDetailDto,
  SectionPerformanceDto,
  SectionPerformanceQuery,
} from './school-performance.schemas.js';

const toCount = (value: string | number | null | undefined) => Number(value ?? 0);
const EXAM_OPTION_LIMIT = 200;

type FiguresDto = SchoolDetailDto['figures'];
type RanksDto = SchoolDetailDto['ranks'];
type SchoolRef = SchoolDetailDto['school'];
type LevelQualifiersDto = SchoolDetailDto['qualifiersByLevel'][number];
type SectionLine = NonNullable<ComparisonDto['schools'][number]['sections']>;
type AppliedFilters = SchoolDetailDto['filters'];

interface SchoolEntry {
  readonly ref: SchoolRef;
  readonly row: SchoolFiguresRow;
  readonly figures: SchoolFigures;
  /** Active and with any registration or published result in scope. */
  readonly participating: boolean;
}

interface Context {
  readonly scope: OrganizationScope;
  readonly now: Date;
  readonly range: ReportingPeriod;
  readonly period: PeriodFilter;
  readonly filters: Filters;
}

function figuresOf(row: SchoolFiguresRow): SchoolFigures {
  return {
    schoolId: row.school_id,
    name: row.name,
    registered: toCount(row.registered),
    appeared: toCount(row.appeared),
    results: toCount(row.results),
    passed: toCount(row.passed),
    averageScore: toPercentage(row.average),
    qualifiers: toCount(row.qualifiers),
  };
}

export function figuresDto(figures: SchoolFigures): FiguresDto {
  return {
    registered: figures.registered,
    appeared: figures.appeared,
    absent: Math.max(figures.registered - figures.appeared, 0),
    participationRate: rate(figures.appeared, figures.registered),
    results: figures.results,
    passed: figures.passed,
    failed: figures.results - figures.passed,
    passRate: rate(figures.passed, figures.results),
    averageScore: figures.averageScore,
    qualifiers: figures.qualifiers,
  };
}

function refOf(row: {
  school_id?: string;
  id?: string;
  code: string | null;
  name: string;
  is_active: boolean;
}): SchoolRef {
  return {
    id: row.school_id ?? row.id ?? '',
    code: row.code,
    name: row.name,
    isActive: row.is_active,
  };
}

function line(rows: readonly SectionRow[], sections: readonly string[]): SectionLine {
  const whole = rows.find((row) => row.section === null);
  return {
    whole: {
      average: toPercentage(whole?.average ?? null),
      students: toCount(whole?.students),
    },
    cells: sections.map((section) => {
      const cell = rows.find((row) => row.section === section);
      return {
        section,
        average: toPercentage(cell?.average ?? null),
        students: toCount(cell?.students),
      };
    }),
  };
}

/**
 * School Performance Comparison: rankings, section heatmap, multi-school comparison and school
 * detail across the caller's organization (from the session). Read-only; reads are not audited
 * (aggregates only), denials are (by `requireAccess`). Rules: school-performance.rules.ts and
 * docs/school-performance-api.md.
 */
export class SchoolPerformanceService {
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
    return new SchoolPerformanceRepository(this.deps.db);
  }

  /** Period (default: the last 365 days, as the dashboards) and filter ids checked against the organization. */
  async context(scope: OrganizationScope, query: PerformanceFilters): Promise<Context> {
    const now = this.now();
    const range = resolveDashboardPeriod(query, now, this.deps.timeZone);
    const filters: Filters = {
      categoryId: query.categoryId,
      examLevelId: query.examLevelId,
      examId: query.examId,
    };
    await this.checkFilters(scope, filters);
    return { scope, now, range, period: { range, timeZone: this.deps.timeZone }, filters };
  }

  /**
   * An id the organization does not have is a 400 naming the field; so is an exam outside the
   * chosen level or category (it would silently show nothing).
   */
  async checkFilters(scope: OrganizationScope, filters: Filters): Promise<void> {
    if (!filters.categoryId && !filters.examLevelId && !filters.examId) return;
    const found = await this.repository().filterRecords(scope, filters);
    const issues: { field: string; issue: string }[] = [];
    if (filters.categoryId && !found?.category) {
      issues.push({ field: 'categoryId', issue: 'no such category in your organization' });
    }
    if (filters.examLevelId && !found?.level) {
      issues.push({ field: 'examLevelId', issue: 'no such exam level in your organization' });
    }
    if (filters.examId) {
      if (!found?.exam_level_id) {
        issues.push({ field: 'examId', issue: 'no such exam in your organization' });
      } else {
        if (filters.examLevelId && found.exam_level_id !== filters.examLevelId) {
          issues.push({ field: 'examId', issue: 'the exam is not at the selected exam level' });
        }
        if (filters.categoryId && found.exam_category_id !== filters.categoryId) {
          issues.push({ field: 'examId', issue: 'the exam is not for the selected category' });
        }
      }
    }
    if (issues.length > 0) throw AppError.validation(issues);
  }

  private applied(context: Context): AppliedFilters {
    return {
      period: context.range,
      categoryId: context.filters.categoryId ?? null,
      examLevelId: context.filters.examLevelId ?? null,
      examId: context.filters.examId ?? null,
    };
  }

  private async entries(context: Context): Promise<SchoolEntry[]> {
    const rows = await this.repository().schoolFigures(
      context.scope,
      context.period,
      context.now,
      context.filters,
    );
    return rows.map((row) => {
      const figures = figuresOf(row);
      return {
        ref: refOf(row),
        row,
        figures,
        participating: row.is_active && (figures.registered > 0 || figures.results > 0),
      };
    });
  }

  /** Rankings of every metric over the participating (active) schools. */
  private rankingsOf(entries: readonly SchoolEntry[]): Record<Metric, RankedSchool[]> {
    const participating = entries.filter((entry) => entry.participating).map((e) => e.figures);
    return Object.fromEntries(
      METRICS.map((metric) => [metric, rankSchools(metric, participating)]),
    ) as Record<Metric, RankedSchool[]>;
  }

  private ranksOf(entry: SchoolEntry, rankings: Record<Metric, RankedSchool[]>): RanksDto {
    const result = {} as Record<Metric, RanksDto[Metric]>;
    for (const metric of METRICS) {
      const list = rankings[metric];
      const rankedSchools = list.filter((item) => item.status === 'RANKED').length;
      const found = list.find((item) => item.schoolId === entry.ref.id);
      const value = metricValue(metric, entry.figures);
      result[metric] = found
        ? {
            rank: found.rank,
            status: found.status,
            value: found.value,
            sampleSize: found.sampleSize,
            minimumSample: found.minimumSample,
            rankedSchools,
          }
        : {
            rank: null,
            // Inactive schools are never compared; a silent active school has no data.
            status: entry.ref.isActive ? 'NO_DATA' : 'NOT_RANKED',
            value: value.value,
            sampleSize: value.sampleSize,
            minimumSample: value.minimumSample,
            rankedSchools,
          };
    }
    return result;
  }

  private async levelQualifiers(
    context: Context,
    schoolIds: readonly string[],
  ): Promise<Map<string, LevelQualifiersDto[]>> {
    const repository = this.repository();
    const [levels, rows] = await Promise.all([
      repository.levels(context.scope),
      repository.levelQualifiers(
        context.scope,
        context.period,
        context.now,
        context.filters,
        schoolIds,
      ),
    ]);
    const refs: LevelRef[] = levels.map((level) => ({
      id: level.id,
      name: level.name,
      sequence: level.sequence,
      isActive: level.is_active,
    }));
    const bySchool = new Map<string, LevelQualifiersDto[]>();
    for (const row of rows) {
      const level = refs.find((item) => item.id === row.exam_level_id);
      if (!level) continue;
      const next = nextLevel(level, refs);
      const studentsWithResults = toCount(row.students_with_results);
      const qualifiers = next ? toCount(row.qualifiers) : 0;
      const list = bySchool.get(row.school_id) ?? [];
      list.push({
        level: { id: level.id, name: level.name, sequence: level.sequence },
        nextLevel: next ? { id: next.id, name: next.name, sequence: next.sequence } : null,
        studentsWithResults,
        qualifiers,
        qualificationRate: next ? rate(qualifiers, studentsWithResults) : null,
      });
      bySchool.set(row.school_id, list);
    }
    for (const list of bySchool.values()) list.sort((a, b) => a.level.sequence - b.level.sequence);
    return bySchool;
  }

  private async sectionsFor(scope: OrganizationScope, examId: string) {
    const repository = this.repository();
    const [names, rows] = await Promise.all([
      repository.examSections(scope, examId),
      repository.sections(scope, examId),
    ]);
    const bySchool = new Map<string | null, SectionRow[]>();
    for (const row of rows) {
      const list = bySchool.get(row.school_id) ?? [];
      list.push(row);
      bySchool.set(row.school_id, list);
    }
    return { names, bySchool };
  }

  // --- options -------------------------------------------------------------------------------

  async options(scope: OrganizationScope): Promise<OptionsDto> {
    const now = this.now();
    const repository = this.repository();
    const [schools, categories, levels, exams] = await Promise.all([
      repository.schools(scope),
      repository.categories(scope),
      repository.levels(scope),
      repository.exams(scope, EXAM_OPTION_LIMIT),
    ]);
    return {
      timeZone: this.deps.timeZone,
      today: currentPeriods(now, this.deps.timeZone).today.to,
      defaultPeriod: defaultPeriod(now, this.deps.timeZone),
      maxRangeDays: MAX_PERIOD_DAYS,
      metrics: METRICS.map((metric) => ({
        metric,
        label: METRIC_LABELS[metric],
        definition: METRIC_DEFINITIONS[metric],
        minimumSample: metricValue(metric, {
          schoolId: '',
          name: '',
          registered: 0,
          appeared: 0,
          results: 0,
          passed: 0,
          averageScore: null,
          qualifiers: 0,
        }).minimumSample,
      })),
      schools: schools.map(refOf),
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
      compare: { min: MIN_COMPARE, max: MAX_COMPARE },
      filters: { examCycle: { available: false, reason: 'NOT_IMPLEMENTED' } },
    };
  }

  // --- rankings ------------------------------------------------------------------------------

  /** Every line of the ranking (the export uses all of them). */
  async rankingLines(scope: OrganizationScope, query: PerformanceFilters & { metric: Metric }) {
    const context = await this.context(scope, query);
    const entries = await this.entries(context);
    const ranking = rankSchools(
      query.metric,
      entries.filter((entry) => entry.participating).map((entry) => entry.figures),
    );
    const byId = new Map(entries.map((entry) => [entry.ref.id, entry]));
    const items: RankingsDto['items'] = ranking.flatMap((item) => {
      const entry = byId.get(item.schoolId);
      if (!entry) return [];
      return [
        {
          rank: item.rank,
          status: item.status,
          school: entry.ref,
          value: item.value,
          sampleSize: item.sampleSize,
          minimumSample: item.minimumSample,
          figures: figuresDto(entry.figures),
        },
      ];
    });
    return {
      context,
      items,
      rankedSchools: ranking.filter((item) => item.status === 'RANKED').length,
    };
  }

  async rankings(scope: OrganizationScope, query: RankingsQuery): Promise<RankingsDto> {
    if (query.schoolId) await this.requireSchool(scope, query.schoolId, 'schoolId');
    const { context, items, rankedSchools } = await this.rankingLines(scope, query);
    const visible = query.schoolId
      ? items.filter((item) => item.school.id === query.schoolId)
      : items;
    const offset = (query.page - 1) * query.pageSize;
    return {
      generatedAt: context.now.toISOString(),
      metric: {
        metric: query.metric,
        label: METRIC_LABELS[query.metric],
        definition: METRIC_DEFINITIONS[query.metric],
      },
      filters: this.applied(context),
      rankedSchools,
      participatingSchools: items.length,
      items: visible.slice(offset, offset + query.pageSize),
      page: buildPageMeta(query, visible.length),
    };
  }

  // --- section heatmap -----------------------------------------------------------------------

  async sectionPerformance(
    scope: OrganizationScope,
    query: SectionPerformanceQuery,
  ): Promise<SectionPerformanceDto> {
    const repository = this.repository();
    const exam = await repository.exam(scope, query.examId);
    if (!exam)
      throw AppError.validation([{ field: 'examId', issue: 'no such exam in your organization' }]);
    if (query.categoryId && exam.category_id !== query.categoryId) {
      await this.checkFilters(scope, { categoryId: query.categoryId });
      throw AppError.validation([
        { field: 'examId', issue: 'the exam is not for the selected category' },
      ]);
    }
    const selected = query.schoolIds ?? [];
    if (selected.length > 0) await this.requireSchools(scope, selected);
    const [schools, sections] = await Promise.all([
      repository.schools(scope),
      this.sectionsFor(scope, exam.id),
    ]);
    const included = schools.filter((school) =>
      selected.length > 0 ? selected.includes(school.id) : sections.bySchool.has(school.id),
    );
    return {
      generatedAt: this.now().toISOString(),
      exam: {
        id: exam.id,
        code: exam.code,
        title: exam.title,
        startsAt: exam.starts_at?.toISOString() ?? null,
        level: { id: exam.exam_level_id, name: exam.level_name },
        category: { id: exam.category_id, name: exam.category_name },
      },
      sections: sections.names,
      scale: { min: 0, max: 100, unit: 'PERCENT' },
      organization: line(sections.bySchool.get(null) ?? [], sections.names),
      schools: included.map((school) => ({
        school: refOf(school),
        ...line(sections.bySchool.get(school.id) ?? [], sections.names),
      })),
    };
  }

  // --- comparison ----------------------------------------------------------------------------

  async comparison(scope: OrganizationScope, query: ComparisonQuery): Promise<ComparisonDto> {
    await this.requireSchools(scope, query.schoolIds);
    const context = await this.context(scope, query);
    const entries = await this.entries(context);
    const rankings = this.rankingsOf(entries);
    const qualifiers = await this.levelQualifiers(context, query.schoolIds);
    const sections = context.filters.examId
      ? await this.sectionsFor(scope, context.filters.examId)
      : null;
    const byId = new Map(entries.map((entry) => [entry.ref.id, entry]));
    return {
      generatedAt: context.now.toISOString(),
      filters: this.applied(context),
      metrics: METRICS.map((metric) => ({
        metric,
        label: METRIC_LABELS[metric],
        definition: METRIC_DEFINITIONS[metric],
      })),
      sections: sections?.names ?? null,
      sectionsUnavailableReason: sections ? null : 'SELECT_ONE_EXAM',
      schools: query.schoolIds.flatMap((schoolId) => {
        const entry = byId.get(schoolId);
        if (!entry) return [];
        return [
          {
            school: entry.ref,
            figures: figuresDto(entry.figures),
            ranks: this.ranksOf(entry, rankings),
            qualifiersByLevel: qualifiers.get(schoolId) ?? [],
            sections: sections ? line(sections.bySchool.get(schoolId) ?? [], sections.names) : null,
          },
        ];
      }),
    };
  }

  // --- school detail -------------------------------------------------------------------------

  async schoolDetail(
    scope: OrganizationScope,
    schoolId: string,
    query: PerformanceFilters,
  ): Promise<SchoolDetailDto> {
    const school = await this.repository().school(scope, schoolId);
    if (!school) throw AppError.notFound('school');
    const context = await this.context(scope, query);
    const entries = await this.entries(context);
    const entry = entries.find((item) => item.ref.id === schoolId);
    if (!entry) throw AppError.notFound('school');
    const rankings = this.rankingsOf(entries);
    const [qualifiers, exams, sections] = await Promise.all([
      this.levelQualifiers(context, [schoolId]),
      this.repository().schoolExams(scope, schoolId, context.period, context.now, context.filters),
      context.filters.examId ? this.sectionsFor(scope, context.filters.examId) : null,
    ]);
    const examTitle = context.filters.examId
      ? ((await this.repository().exam(scope, context.filters.examId))?.title ?? '')
      : '';
    return {
      generatedAt: context.now.toISOString(),
      filters: this.applied(context),
      school: entry.ref,
      figures: figuresDto(entry.figures),
      ranks: this.ranksOf(entry, rankings),
      qualifiersByLevel: qualifiers.get(schoolId) ?? [],
      organization: this.organizationFigures(entries),
      exams: exams.map((row) => {
        const registered = toCount(row.registered);
        const appeared = toCount(row.appeared);
        const results = toCount(row.results);
        const passed = toCount(row.passed);
        return {
          exam: { id: row.exam_id, code: row.code, title: row.title, level: row.level_name },
          startsAt: row.starts_at.toISOString(),
          registered,
          appeared,
          participationRate: rate(appeared, registered),
          results,
          passed,
          passRate: rate(passed, results),
          averageScore: toPercentage(row.average),
        };
      }),
      sections:
        sections && context.filters.examId
          ? {
              exam: { id: context.filters.examId, title: examTitle },
              names: sections.names,
              school: line(sections.bySchool.get(schoolId) ?? [], sections.names),
              organization: line(sections.bySchool.get(null) ?? [], sections.names),
            }
          : null,
      sectionsUnavailableReason: context.filters.examId ? null : 'SELECT_ONE_EXAM',
    };
  }

  /**
   * Organization-wide figures over the ACTIVE schools: rates from summed counts and the mean of
   * every best result (weighted by results), never an average of school averages.
   */
  private organizationFigures(entries: readonly SchoolEntry[]): SchoolDetailDto['organization'] {
    const active = entries.filter((entry) => entry.ref.isActive);
    const sum = (pick: (figures: SchoolFigures) => number) =>
      active.reduce((total, entry) => total + pick(entry.figures), 0);
    const results = sum((figures) => figures.results);
    const weighted = active.reduce(
      (total, entry) => total + Number(entry.row.average_raw ?? 0) * entry.figures.results,
      0,
    );
    return {
      averageScore: results > 0 ? round2(weighted / results) : null,
      passRate: rate(
        sum((figures) => figures.passed),
        results,
      ),
      participationRate: rate(
        sum((figures) => figures.appeared),
        sum((figures) => figures.registered),
      ),
    };
  }

  // --- checks --------------------------------------------------------------------------------

  async requireSchool(scope: OrganizationScope, schoolId: string, field: string): Promise<void> {
    const known = await this.repository().knownSchools(scope, [schoolId]);
    if (known.length === 0) {
      throw AppError.validation([{ field, issue: 'no such school in your organization' }]);
    }
  }

  async requireSchools(scope: OrganizationScope, schoolIds: readonly string[]): Promise<void> {
    const known = new Set(await this.repository().knownSchools(scope, schoolIds));
    const unknown = schoolIds.filter((id) => !known.has(id));
    if (unknown.length > 0) {
      throw AppError.validation(
        unknown.map((id) => ({
          field: 'schoolIds',
          issue: `no such school in your organization: ${id}`,
        })),
      );
    }
  }
}
