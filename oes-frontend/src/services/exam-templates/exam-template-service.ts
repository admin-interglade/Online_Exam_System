import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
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
import { EXAM_TEMPLATE_ENDPOINTS } from '@/services/endpoints';
import {
  type Difficulty,
  type ExamTemplate,
  type ExamTemplateListQuery,
  type ExamTemplateOptions,
  type ExamTemplatePage,
  type ExamTemplateSummary,
  MULTIPLE_CHOICE_SCORING,
  type NavigationMode,
  PROCTORING_ACTIONS,
  type ProctoringPolicy,
  type ProgressionType,
  type ResumePolicy,
  RULE_EVENT_TYPES,
  type ScoringConfig,
  type TemplateAllowedActions,
  type TemplateConfiguration,
  type TemplateLevelRef,
  type TemplateRef,
  type TemplateType,
  type TemplateValidation,
  TIE_BREAKERS,
  type UsableTemplateVersion,
  VIOLATION_RULE_ACTIONS,
  VIOLATION_RULE_METRICS,
  type ViolationRules,
} from '@/types/exam-templates';

/*
 * Wire format of the oes-backend `exam-templates` module (docs/exam-templates-api.md). This is
 * the only place that knows field names. A response that lacks a required value is a broken
 * response and becomes an ApiError: counts, statuses and versions are never guessed.
 */

const TEMPLATE_TYPES: readonly TemplateType[] = ['PRACTICE', 'ACTUAL'];
const NAVIGATION_MODES: readonly NavigationMode[] = ['FREE', 'LOCKED_SEQUENTIAL'];
const PROGRESSION_TYPES: readonly ProgressionType[] = ['NONE', 'RANK', 'PERCENTILE'];
const DIFFICULTIES: readonly Difficulty[] = ['EASY', 'MEDIUM', 'HARD'];

export const EXAM_TEMPLATE_QUERY_KEYS = {
  all: ['exam-templates'] as const,
  options: () => [...EXAM_TEMPLATE_QUERY_KEYS.all, 'options'] as const,
  usable: (categoryId: string, examLevelId: string) =>
    [...EXAM_TEMPLATE_QUERY_KEYS.all, 'usable', categoryId, examLevelId] as const,
  lists: () => [...EXAM_TEMPLATE_QUERY_KEYS.all, 'list'] as const,
  list: (query: ExamTemplateListQuery) => [...EXAM_TEMPLATE_QUERY_KEYS.lists(), query] as const,
  details: (id: string) => [...EXAM_TEMPLATE_QUERY_KEYS.all, 'detail', id] as const,
  /** `version` null: the latest version. */
  detail: (id: string, version: number | null) =>
    [...EXAM_TEMPLATE_QUERY_KEYS.details(id), version ?? 'latest'] as const,
};

function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

const nullableNumber = (value: unknown) =>
  value === null || value === undefined ? null : number(value);

const texts = (value: unknown) => list(value).map(text);

function ref(value: unknown): TemplateRef {
  const raw = record(value);
  return { id: text(raw.id), name: text(raw.name), active: bool(raw.active) };
}

function levelRef(value: unknown): TemplateLevelRef {
  return { ...ref(value), sequence: count(record(value).sequence) };
}

function allowedActions(value: unknown): TemplateAllowedActions {
  const raw = record(value);
  return {
    edit: bool(raw.edit),
    validate: bool(raw.validate),
    publish: bool(raw.publish),
    createVersion: bool(raw.createVersion),
  };
}

function parseValidation(value: unknown): TemplateValidation | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return {
    status: oneOf(raw.status, ['PASSED', 'FAILED']),
    publishable: bool(raw.publishable),
    validatedAt: text(raw.validatedAt),
    sections: list(raw.sections).map((item) => {
      const section = record(item);
      return {
        position: count(section.position),
        name: text(section.name),
        requiredCount: count(section.requiredCount),
        availableCount: count(section.availableCount),
        missingCount: count(section.missingCount),
        shortfalls: list(section.shortfalls).map((entry) => {
          const shortfall = record(entry);
          return {
            difficulty:
              shortfall.difficulty === null ? null : oneOf(shortfall.difficulty, DIFFICULTIES),
            topics: texts(shortfall.topics),
            required: count(shortfall.required),
            available: count(shortfall.available),
            missing: count(shortfall.missing),
          };
        }),
      };
    }),
    errors: list(raw.errors).map((item) => {
      const issue = record(item);
      return { field: nullableText(issue.field), message: text(issue.message) };
    }),
  };
}

/** A missing or null policy means "none set on the template"; a broken one is a broken response. */
export function readResumePolicy(value: unknown): ResumePolicy | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return {
    enabled: bool(raw.enabled),
    maxResumes: count(raw.maxResumes),
    allowNewTabResume: bool(raw.allowNewTabResume),
    allowBrowserRestart: bool(raw.allowBrowserRestart),
    timerContinuesWhileOffline: true,
  };
}

/** Same rule as the resume policy: absent means "none set", a broken one is a broken response. */
export function readProctoringPolicy(value: unknown): ProctoringPolicy | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return {
    enabled: bool(raw.enabled),
    maxViolations: count(raw.maxViolations),
    flagAfter: count(raw.flagAfter),
    action: oneOf(raw.action, PROCTORING_ACTIONS),
  };
}

/** Absent means "no custom rules"; a broken one is a broken response. */
export function readViolationRules(value: unknown): ViolationRules | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return {
    enabled: bool(raw.enabled),
    events: list(raw.events).map((item) => {
      const event = record(item);
      if (typeof event.weight !== 'number') throw new ShapeError('weight');
      return {
        eventType: oneOf(event.eventType, RULE_EVENT_TYPES),
        weight: event.weight,
        countsAsViolation: bool(event.countsAsViolation),
      };
    }),
    thresholds: list(raw.thresholds).map((item) => {
      const threshold = record(item);
      if (typeof threshold.value !== 'number') throw new ShapeError('value');
      return {
        id: text(threshold.id),
        metric: oneOf(threshold.metric, VIOLATION_RULE_METRICS),
        ...(threshold.eventType === undefined || threshold.eventType === null
          ? {}
          : { eventType: oneOf(threshold.eventType, RULE_EVENT_TYPES) }),
        value: threshold.value,
        action: oneOf(threshold.action, VIOLATION_RULE_ACTIONS),
        ...(typeof threshold.message === 'string' ? { message: threshold.message } : {}),
      };
    }),
  };
}

/** Same rule as the other policies: absent means "none set", a broken one is a broken response. */
export function readScoringConfig(value: unknown): ScoringConfig | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  const qualification =
    raw.qualification === null || raw.qualification === undefined ? {} : record(raw.qualification);
  const multipleChoice =
    raw.multipleChoice === null || raw.multipleChoice === undefined
      ? null
      : oneOf(raw.multipleChoice, MULTIPLE_CHOICE_SCORING);
  return {
    scorePrecision: count(raw.scorePrecision),
    percentagePrecision: count(raw.percentagePrecision),
    allowNegativeScores: bool(raw.allowNegativeScores),
    multipleChoice,
    sectionMinimumPercentage: nullableNumber(raw.sectionMinimumPercentage),
    tieBreakers: list(raw.tieBreakers ?? []).map((item) => oneOf(item, TIE_BREAKERS)),
    qualification: { nextLevel: nullableText(qualification.nextLevel) },
    sections: list(raw.sections ?? []).map((item) => record(item)),
  };
}

function readTemplate(data: unknown): ExamTemplate {
  const raw = record(data);
  const negative = record(raw.negativeMarking);
  const progression = record(raw.progression);
  return {
    id: text(raw.id),
    versionId: text(raw.versionId),
    version: count(raw.version),
    status: text(raw.status),
    latestVersion: count(raw.latestVersion),
    publishedVersion: raw.publishedVersion === null ? null : count(raw.publishedVersion),
    name: text(raw.name),
    categoryId: text(raw.categoryId),
    category: ref(raw.category),
    examLevelId: text(raw.examLevelId),
    level: levelRef(raw.level),
    templateType: oneOf(raw.templateType, TEMPLATE_TYPES),
    durationMinutes: count(raw.durationMinutes),
    navigationMode: oneOf(raw.navigationMode, NAVIGATION_MODES),
    negativeMarking: {
      enabled: bool(negative.enabled),
      marksPerWrongAnswer: nullableNumber(negative.marksPerWrongAnswer),
    },
    passing: { overallPercentage: nullableNumber(record(raw.passing).overallPercentage) },
    progression: {
      type: oneOf(progression.type, PROGRESSION_TYPES),
      value: nullableNumber(progression.value),
    },
    resumePolicy: readResumePolicy(raw.resumePolicy),
    proctoringPolicy: readProctoringPolicy(raw.proctoringPolicy),
    violationRules: readViolationRules(raw.violationRules),
    scoringConfig: readScoringConfig(raw.scoringConfig),
    sections: list(raw.sections).map((item) => {
      const section = record(item);
      const mix = section.difficultyMix === null ? null : record(section.difficultyMix);
      return {
        id: text(section.id),
        position: count(section.position),
        name: text(section.name),
        questionCount: count(section.questionCount),
        topics: texts(section.topics),
        difficultyMix: mix && {
          easy: count(mix.easy),
          medium: count(mix.medium),
          hard: count(mix.hard),
        },
        marksPerQuestion: number(section.marksPerQuestion),
        durationMinutes: section.durationMinutes === null ? null : count(section.durationMinutes),
        minimumScore: nullableNumber(section.minimumScore),
      };
    }),
    totalQuestions: count(raw.totalQuestions),
    totalMarks: number(raw.totalMarks),
    validation: parseValidation(raw.validation),
    publishedAt: nullableText(raw.publishedAt),
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
    versions: list(raw.versions).map((item) => {
      const version = record(item);
      return {
        versionId: text(version.versionId),
        version: count(version.version),
        status: text(version.status),
        publishedAt: nullableText(version.publishedAt),
        createdAt: text(version.createdAt),
        updatedAt: text(version.updatedAt),
        examCount: count(version.examCount),
      };
    }),
    allowedActions: allowedActions(raw.allowedActions),
  };
}

/** The published versions an exam may follow; a malformed entry makes the whole list broken. */
export function parseUsableVersions(payload: unknown): UsableTemplateVersion[] {
  return parseEnvelope(payload, 'usable template versions', (data) =>
    list(data).map((item) => {
      const raw = record(item);
      return {
        versionId: text(raw.versionId),
        templateId: text(raw.templateId),
        version: count(raw.version),
        name: text(raw.name),
        durationMinutes: count(raw.durationMinutes),
        sectionCount: count(raw.sectionCount),
        totalQuestions: count(raw.totalQuestions),
        publishedAt: nullableText(raw.publishedAt),
        examCount: count(raw.examCount),
      };
    }),
  );
}

export function parseTemplate(payload: unknown): ExamTemplate {
  return parseEnvelope(payload, 'exam template', readTemplate);
}

function readSummary(value: unknown): ExamTemplateSummary {
  const raw = record(value);
  return {
    id: text(raw.id),
    name: text(raw.name),
    category: ref(raw.category),
    level: levelRef(raw.level),
    templateType: oneOf(raw.templateType, TEMPLATE_TYPES),
    version: count(raw.version),
    status: text(raw.status),
    publishedVersion: raw.publishedVersion === null ? null : count(raw.publishedVersion),
    sectionCount: count(raw.sectionCount),
    totalQuestions: count(raw.totalQuestions),
    durationMinutes: count(raw.durationMinutes),
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
    allowedActions: allowedActions(raw.allowedActions),
  };
}

export function parseTemplatePage(payload: unknown): ExamTemplatePage {
  return parseEnvelope(payload, 'exam template list', (data) => ({
    items: list(data).map(readSummary),
    page: pageMeta(record(record(payload).meta).pagination),
  }));
}

export function parseTemplateOptions(payload: unknown): ExamTemplateOptions {
  return parseEnvelope(payload, 'exam template options', (data) => {
    const raw = record(data);
    const limits = record(raw.limits);
    return {
      categories: list(raw.categories).map((item) => {
        const category = record(item);
        return { id: text(category.id), name: text(category.name) };
      }),
      levels: list(raw.levels).map((item) => {
        const level = record(item);
        return {
          id: text(level.id),
          name: text(level.name),
          code: text(level.code),
          sequence: count(level.sequence),
        };
      }),
      templateTypes: list(raw.templateTypes).map((item) => oneOf(item, TEMPLATE_TYPES)),
      navigationModes: list(raw.navigationModes).map((item) => oneOf(item, NAVIGATION_MODES)),
      statuses: texts(raw.statuses),
      progressionTypes: list(raw.progressionTypes).map((item) => oneOf(item, PROGRESSION_TYPES)),
      topics: texts(raw.topics),
      defaults: list(raw.defaults).map((item) => {
        const entry = record(item);
        return {
          examLevelId: text(entry.examLevelId),
          sectionCount: count(entry.sectionCount),
          questionsPerSection: count(entry.questionsPerSection),
        };
      }),
      limits: {
        name: count(limits.name),
        sectionName: count(limits.sectionName),
        maxSections: count(limits.maxSections),
        maxQuestionsPerSection: count(limits.maxQuestionsPerSection),
        maxTopicsPerSection: count(limits.maxTopicsPerSection),
        topicName: count(limits.topicName),
        maxDurationMinutes: count(limits.maxDurationMinutes),
        maxMarksPerQuestion: number(limits.maxMarksPerQuestion),
      },
    };
  });
}

/** Only filters that are set are sent; the backend rejects empty values. */
export function templateListParams(query: ExamTemplateListQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
    sort: `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`,
  };
  if (query.q.trim() !== '') params.q = query.q.trim();
  if (query.categoryId) params.categoryId = query.categoryId;
  if (query.examLevelId) params.examLevelId = query.examLevelId;
  if (query.templateType) params.templateType = query.templateType;
  if (query.status) params.status = query.status;
  return params;
}

/** An operation without an agreed endpoint can never reach the network. */
function agreed<T>(endpoint: T | null): T {
  if (endpoint === null) {
    throw new ApiError('unknown', { cause: 'Exam template endpoint is not agreed yet' });
  }
  return endpoint;
}

/** Exam template management for Portal Admins. Every call throws ApiError on failure. */
export const examTemplateService = {
  async fetchOptions(signal?: AbortSignal): Promise<ExamTemplateOptions> {
    return parseTemplateOptions(
      await http.get<unknown>(agreed(EXAM_TEMPLATE_ENDPOINTS.options), { signal }),
    );
  },

  /** Published actual versions of one category and level that an exam may follow. */
  async fetchUsableVersions(
    categoryId: string,
    examLevelId: string,
    signal?: AbortSignal,
  ): Promise<UsableTemplateVersion[]> {
    return parseUsableVersions(
      await http.get<unknown>(agreed(EXAM_TEMPLATE_ENDPOINTS.usableVersions), {
        params: { categoryId, examLevelId },
        signal,
      }),
    );
  },

  async fetchTemplates(
    query: ExamTemplateListQuery,
    signal?: AbortSignal,
  ): Promise<ExamTemplatePage> {
    return parseTemplatePage(
      await http.get<unknown>(agreed(EXAM_TEMPLATE_ENDPOINTS.list), {
        signal,
        params: templateListParams(query),
      }),
    );
  },

  /** The latest version, or one earlier version. */
  async fetchTemplate(
    id: string,
    version: number | null,
    signal?: AbortSignal,
  ): Promise<ExamTemplate> {
    return parseTemplate(
      await http.get<unknown>(agreed(EXAM_TEMPLATE_ENDPOINTS.detail)(id), {
        signal,
        ...(version !== null ? { params: { version: String(version) } } : {}),
      }),
    );
  },

  /** Creates the template as a draft. Never retried: a repeat would create a second template. */
  async createTemplate(input: TemplateConfiguration): Promise<ExamTemplate> {
    return parseTemplate(await http.post<unknown>(agreed(EXAM_TEMPLATE_ENDPOINTS.create), input));
  },

  async updateTemplate(
    id: string,
    input: TemplateConfiguration,
    expectedUpdatedAt: string,
  ): Promise<ExamTemplate> {
    return parseTemplate(
      await http.put<unknown>(agreed(EXAM_TEMPLATE_ENDPOINTS.update)(id), {
        ...input,
        expectedUpdatedAt,
      }),
    );
  },

  /** Asks the backend to check the saved draft against the approved question bank. */
  async validateTemplate(id: string, expectedUpdatedAt: string): Promise<ExamTemplate> {
    return parseTemplate(
      await http.post<unknown>(agreed(EXAM_TEMPLATE_ENDPOINTS.validate)(id), {
        expectedUpdatedAt,
      }),
    );
  },

  /** The backend checks again and decides; the response carries the status and version. */
  async publishTemplate(id: string, expectedUpdatedAt: string): Promise<ExamTemplate> {
    return parseTemplate(
      await http.post<unknown>(agreed(EXAM_TEMPLATE_ENDPOINTS.publish)(id), { expectedUpdatedAt }),
    );
  },

  /** The backend creates the next draft version and returns it. */
  async createVersion(id: string): Promise<ExamTemplate> {
    return parseTemplate(await http.post<unknown>(agreed(EXAM_TEMPLATE_ENDPOINTS.versions)(id)));
  },
};
