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
  type AppliedFilters,
  type Comparison,
  DELIVERY_STATUSES,
  EXPORT_FORMATS,
  EXPORT_STATUSES,
  EXPORT_TYPES,
  type Figures,
  type LevelQualifiers,
  type LevelRef,
  type MetricInfo,
  METRICS,
  type PerformanceExport,
  type PerformanceOptions,
  type Rank,
  RANK_STATUSES,
  type Rankings,
  type Ranks,
  type SchoolDetail,
  type SchoolRef,
  type SectionLine,
  type SectionPerformance,
  type Share,
  type SharedReport,
  type SharedReportPage,
  type SharedReportSummary,
  type ShareRecipients,
  type ShareSummary,
} from '@/types/school-performance';

/*
 * Narrowing parsers for School Performance Comparison (`{ data }` envelope). A malformed figure is
 * an error, never a silent default: the view shows its error state rather than a misleading
 * number. `null` figures are kept: they mean "no data" and show as "—", never as 0.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function day(value: unknown): string {
  const result = text(value);
  if (!DAY.test(result)) throw new ShapeError();
  return result;
}

function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

const nullableNumber = (value: unknown) => (value === null ? null : number(value));

function percentage(value: unknown): number | null {
  const result = nullableNumber(value);
  if (result !== null && (result < 0 || result > 100)) throw new ShapeError();
  return result;
}

const nullableCount = (value: unknown) => (value === null ? null : count(value));

function school(value: unknown): SchoolRef {
  const raw = record(value);
  return {
    id: text(raw.id),
    code: nullableText(raw.code),
    name: text(raw.name),
    isActive: bool(raw.isActive),
  };
}

function level(value: unknown): LevelRef {
  const raw = record(value);
  return { id: text(raw.id), name: text(raw.name), sequence: number(raw.sequence) };
}

function metricInfo(value: unknown): MetricInfo {
  const raw = record(value);
  return {
    metric: oneOf(raw.metric, METRICS),
    label: text(raw.label),
    definition: text(raw.definition),
  };
}

function period(value: unknown) {
  const raw = record(value);
  return { from: day(raw.from), to: day(raw.to) };
}

function applied(value: unknown): AppliedFilters {
  const raw = record(value);
  return {
    period: period(raw.period),
    categoryId: nullableText(raw.categoryId),
    examLevelId: nullableText(raw.examLevelId),
    examId: nullableText(raw.examId),
  };
}

function figures(value: unknown): Figures {
  const raw = record(value);
  return {
    registered: count(raw.registered),
    appeared: count(raw.appeared),
    absent: count(raw.absent),
    participationRate: percentage(raw.participationRate),
    results: count(raw.results),
    passed: count(raw.passed),
    failed: count(raw.failed),
    passRate: percentage(raw.passRate),
    averageScore: percentage(raw.averageScore),
    qualifiers: count(raw.qualifiers),
  };
}

function rank(value: unknown): Rank {
  const raw = record(value);
  return {
    rank: nullableCount(raw.rank),
    status: oneOf(raw.status, RANK_STATUSES),
    value: nullableNumber(raw.value),
    sampleSize: count(raw.sampleSize),
    minimumSample: count(raw.minimumSample),
    rankedSchools: count(raw.rankedSchools),
  };
}

function ranks(value: unknown): Ranks {
  const raw = record(value);
  return {
    AVERAGE_SCORE: rank(raw.AVERAGE_SCORE),
    PASS_RATE: rank(raw.PASS_RATE),
    QUALIFIERS: rank(raw.QUALIFIERS),
    PARTICIPATION: rank(raw.PARTICIPATION),
  };
}

function sectionLine(value: unknown): SectionLine {
  const raw = record(value);
  const whole = record(raw.whole);
  return {
    whole: { average: percentage(whole.average), students: count(whole.students) },
    cells: list(raw.cells).map((item) => {
      const cell = record(item);
      return {
        section: text(cell.section),
        average: percentage(cell.average),
        students: count(cell.students),
      };
    }),
  };
}

function levelQualifiers(value: unknown): LevelQualifiers {
  const raw = record(value);
  return {
    level: level(raw.level),
    nextLevel: raw.nextLevel === null ? null : level(raw.nextLevel),
    studentsWithResults: count(raw.studentsWithResults),
    qualifiers: count(raw.qualifiers),
    qualificationRate: percentage(raw.qualificationRate),
  };
}

function readOptions(value: unknown): PerformanceOptions {
  const raw = record(value);
  const compare = record(raw.compare);
  const cycle = record(record(raw.filters).examCycle);
  return {
    timeZone: text(raw.timeZone),
    today: day(raw.today),
    defaultPeriod: period(raw.defaultPeriod),
    maxRangeDays: count(raw.maxRangeDays),
    metrics: list(raw.metrics).map((item) => ({
      ...metricInfo(item),
      minimumSample: count(record(item).minimumSample),
    })),
    schools: list(raw.schools).map(school),
    categories: list(raw.categories).map((item) => {
      const category = record(item);
      return {
        id: text(category.id),
        name: text(category.name),
        isActive: bool(category.isActive),
      };
    }),
    examLevels: list(raw.examLevels).map((item) => ({
      ...level(item),
      isActive: bool(record(item).isActive),
    })),
    exams: list(raw.exams).map((item) => {
      const exam = record(item);
      return {
        id: text(exam.id),
        code: text(exam.code),
        title: text(exam.title),
        examLevelId: text(exam.examLevelId),
        categoryId: text(exam.categoryId),
        startsAt: nullableText(exam.startsAt),
      };
    }),
    compare: { min: count(compare.min), max: count(compare.max) },
    examCycleAvailable: bool(cycle.available),
  };
}

function readRankings(value: unknown): Rankings {
  const raw = record(value);
  return {
    generatedAt: text(raw.generatedAt),
    metric: metricInfo(raw.metric),
    filters: applied(raw.filters),
    rankedSchools: count(raw.rankedSchools),
    participatingSchools: count(raw.participatingSchools),
    items: list(raw.items).map((item) => {
      const line = record(item);
      return {
        rank: nullableCount(line.rank),
        status: oneOf(line.status, RANK_STATUSES),
        school: school(line.school),
        value: nullableNumber(line.value),
        sampleSize: count(line.sampleSize),
        minimumSample: count(line.minimumSample),
        figures: figures(line.figures),
      };
    }),
    page: pageMeta(raw.page),
  };
}

function readSectionPerformance(value: unknown): SectionPerformance {
  const raw = record(value);
  const exam = record(raw.exam);
  const examLevel = record(exam.level);
  const category = record(exam.category);
  return {
    generatedAt: text(raw.generatedAt),
    exam: {
      id: text(exam.id),
      code: text(exam.code),
      title: text(exam.title),
      startsAt: nullableText(exam.startsAt),
      level: { id: text(examLevel.id), name: text(examLevel.name) },
      category: { id: text(category.id), name: text(category.name) },
    },
    sections: list(raw.sections).map(text),
    organization: sectionLine(raw.organization),
    schools: list(raw.schools).map((item) => ({
      school: school(record(item).school),
      ...sectionLine(item),
    })),
  };
}

function readComparison(value: unknown): Comparison {
  const raw = record(value);
  return {
    generatedAt: text(raw.generatedAt),
    filters: applied(raw.filters),
    metrics: list(raw.metrics).map(metricInfo),
    sections: raw.sections === null ? null : list(raw.sections).map(text),
    sectionsUnavailable: raw.sectionsUnavailableReason !== null,
    schools: list(raw.schools).map((item) => {
      const line = record(item);
      return {
        school: school(line.school),
        figures: figures(line.figures),
        ranks: ranks(line.ranks),
        qualifiersByLevel: list(line.qualifiersByLevel).map(levelQualifiers),
        sections: line.sections === null ? null : sectionLine(line.sections),
      };
    }),
  };
}

function readDetail(value: unknown): SchoolDetail {
  const raw = record(value);
  const organization = record(raw.organization);
  const sections = raw.sections === null ? null : record(raw.sections);
  return {
    generatedAt: text(raw.generatedAt),
    filters: applied(raw.filters),
    school: school(raw.school),
    figures: figures(raw.figures),
    ranks: ranks(raw.ranks),
    qualifiersByLevel: list(raw.qualifiersByLevel).map(levelQualifiers),
    organization: {
      averageScore: percentage(organization.averageScore),
      passRate: percentage(organization.passRate),
      participationRate: percentage(organization.participationRate),
    },
    exams: list(raw.exams).map((item) => {
      const line = record(item);
      const exam = record(line.exam);
      return {
        exam: {
          id: text(exam.id),
          code: text(exam.code),
          title: text(exam.title),
          level: text(exam.level),
        },
        startsAt: text(line.startsAt),
        registered: count(line.registered),
        appeared: count(line.appeared),
        participationRate: percentage(line.participationRate),
        results: count(line.results),
        passed: count(line.passed),
        passRate: percentage(line.passRate),
        averageScore: percentage(line.averageScore),
      };
    }),
    sections: sections
      ? {
          exam: { id: text(record(sections.exam).id), title: text(record(sections.exam).title) },
          names: list(sections.names).map(text),
          school: sectionLine(sections.school),
          organization: sectionLine(sections.organization),
        }
      : null,
  };
}

function readExport(value: unknown): PerformanceExport {
  const raw = record(value);
  const error = raw.error === null ? null : record(raw.error);
  return {
    id: text(raw.id),
    reportType: oneOf(raw.reportType, EXPORT_TYPES),
    format: oneOf(raw.format, EXPORT_FORMATS),
    status: oneOf(raw.status, EXPORT_STATUSES),
    rowCount: nullableCount(raw.rowCount),
    fileName: nullableText(raw.fileName),
    sizeBytes: nullableCount(raw.sizeBytes),
    requestedAt: text(raw.requestedAt),
    completedAt: nullableText(raw.completedAt),
    expiresAt: nullableText(raw.expiresAt),
    error: error ? { code: text(error.code), message: text(error.message) } : null,
    downloadAvailable: bool(raw.downloadAvailable),
  };
}

function recipient(value: unknown) {
  const raw = record(value);
  return { id: text(raw.id), name: nullableText(raw.name), email: text(raw.email) };
}

function readShareSummary(value: unknown): ShareSummary {
  const raw = record(value);
  const sharedBy = record(raw.sharedBy);
  const target = record(raw.school);
  return {
    id: text(raw.id),
    school: { id: text(target.id), name: text(target.name) },
    sharedAt: text(raw.sharedAt),
    sharedBy: { id: nullableText(sharedBy.id), name: nullableText(sharedBy.name) },
    message: nullableText(raw.message),
    recipients: list(raw.recipients).map((item) => {
      const line = record(item);
      return {
        ...recipient(item),
        deliveryStatus: oneOf(line.deliveryStatus, DELIVERY_STATUSES),
        deliveredAt: nullableText(line.deliveredAt),
        viewedAt: nullableText(line.viewedAt),
      };
    }),
  };
}

function readShare(value: unknown): Share {
  return { ...readShareSummary(value), report: readDetail(record(value).report) };
}

function readSharedSummary(value: unknown): SharedReportSummary {
  const raw = record(value);
  return {
    id: text(raw.id),
    sharedAt: text(raw.sharedAt),
    sharedBy: nullableText(raw.sharedBy),
    message: nullableText(raw.message),
  };
}

export const parseOptions = (payload: unknown) =>
  parseEnvelope(payload, 'school performance options', readOptions);
export const parseRankings = (payload: unknown) =>
  parseEnvelope(payload, 'school rankings', readRankings);
export const parseSectionPerformance = (payload: unknown) =>
  parseEnvelope(payload, 'section performance', readSectionPerformance);
export const parseComparison = (payload: unknown) =>
  parseEnvelope(payload, 'school comparison', readComparison);
export const parseSchoolDetail = (payload: unknown) =>
  parseEnvelope(payload, 'school performance detail', readDetail);
export const parseExport = (payload: unknown) =>
  parseEnvelope(payload, 'performance export', readExport);
export const parseExports = (payload: unknown) =>
  parseEnvelope(payload, 'performance exports', (data) => list(data).map(readExport));
export const parseRecipients = (payload: unknown): ShareRecipients =>
  parseEnvelope(payload, 'share recipients', (data) => {
    const raw = record(data);
    return { school: school(raw.school), recipients: list(raw.recipients).map(recipient) };
  });
export const parseShareResult = (payload: unknown) =>
  parseEnvelope(payload, 'share', (data) => {
    const raw = record(data);
    return { share: readShare(raw.share), replayed: bool(raw.replayed) };
  });
export const parseShare = (payload: unknown) => parseEnvelope(payload, 'share', readShare);
export const parseShares = (payload: unknown) =>
  parseEnvelope(payload, 'shares', (data) => {
    const raw = record(data);
    return { items: list(raw.items).map(readShareSummary), page: pageMeta(raw.page) };
  });
export const parseSharedReports = (payload: unknown): SharedReportPage =>
  parseEnvelope(payload, 'shared reports', (data) => {
    const raw = record(data);
    return { items: list(raw.items).map(readSharedSummary), page: pageMeta(raw.page) };
  });
export const parseSharedReport = (payload: unknown): SharedReport =>
  parseEnvelope(payload, 'shared report', (data) => ({
    ...readSharedSummary(data),
    report: readDetail(record(data).report),
  }));
