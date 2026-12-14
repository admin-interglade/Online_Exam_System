import { type ApiError, normalizeApiError } from '@/services/api/api-error';
import {
  DEFAULT_PROCTORING_POLICY,
  DEFAULT_RESUME_POLICY,
  DEFAULT_SCORING_CONFIG,
  type ExamTemplate,
  type ExamTemplateOptions,
  MAX_PRECISION,
  MAX_RESUMES_LIMIT,
  MAX_VIOLATIONS_LIMIT,
  type MultipleChoiceScoring,
  type NavigationMode,
  NEXT_LEVEL_MAX_LENGTH,
  type ProctoringAction,
  type ProctoringPolicy,
  type ProgressionType,
  type ResumePolicy,
  type ScoringConfig,
  type TemplateConfiguration,
  type TemplateLevelDefault,
  type TemplateLimits,
  type TemplateSectionInput,
  type TemplateType,
  type TieBreaker,
} from '@/types/exam-templates';

import {
  isRuleField,
  ruleFieldLabel,
  ruleFormField,
  type RulesValues,
  rulesValues,
  toViolationRules,
  validateRules,
} from './rules-model';

/*
 * The editor's form state. Inputs are kept as the text the administrator typed, so nothing is
 * rounded, clamped or rewritten behind their back; numbers are only produced by
 * `toConfiguration` once `validateTemplate` has accepted the values.
 */

export interface SectionValues {
  /** Stable React key. Not sent. */
  readonly key: string;
  readonly name: string;
  readonly questionCount: string;
  /** Comma-separated topic names. Blank: any topic. */
  readonly topics: string;
  readonly easy: string;
  readonly medium: string;
  readonly hard: string;
  readonly marksPerQuestion: string;
  readonly durationMinutes: string;
  readonly minimumScore: string;
}

export interface TemplateValues extends RulesValues {
  readonly name: string;
  readonly categoryId: string | null;
  readonly examLevelId: string | null;
  readonly templateType: TemplateType | null;
  readonly durationMinutes: string;
  readonly navigationMode: NavigationMode | null;
  readonly negativeEnabled: boolean;
  readonly negativeMarks: string;
  readonly passPercentage: string;
  readonly progressionType: ProgressionType;
  readonly progressionValue: string;
  /** Resume policy (docs/exam-recovery-api.md). */
  readonly resumeEnabled: boolean;
  readonly maxResumes: string;
  readonly allowNewTabResume: boolean;
  readonly allowBrowserRestart: boolean;
  /** Proctoring policy (docs/exam-submission-api.md). */
  readonly proctorEnabled: boolean;
  readonly maxViolations: string;
  readonly flagAfter: string;
  readonly proctorAction: ProctoringAction;
  /** Scoring configuration (docs/exam-evaluation-api.md). */
  readonly scorePrecision: string;
  readonly percentagePrecision: string;
  readonly allowNegativeScores: boolean;
  /** Empty: not configured (multiple-choice questions then score nothing). */
  readonly multipleChoice: MultipleChoiceScoring | '';
  readonly sectionMinPercent: string;
  /** In order of use: the first one that differs decides a tie. */
  readonly tieBreakers: readonly TieBreaker[];
  readonly nextLevel: string;
  /** Per-section marking overrides: kept as the server sent them, not edited in this form. */
  readonly scoringSections: ScoringConfig['sections'];
  readonly sections: readonly SectionValues[];
}

/** Keyed by field path: `name`, `sections`, `sections.0.questionCount`, … */
export type FieldErrors = Readonly<Record<string, string>>;

/** Used until the options request has answered; the backend enforces the real limits. */
export const FALLBACK_LIMITS: TemplateLimits = {
  name: 200,
  sectionName: 100,
  maxSections: 30,
  maxQuestionsPerSection: 200,
  maxTopicsPerSection: 20,
  topicName: 100,
  maxDurationMinutes: 1440,
  maxMarksPerQuestion: 1000,
};

let keySequence = 0;
const nextKey = () => {
  keySequence += 1;
  return `section-${String(keySequence)}`;
};

export function emptySection(name = ''): SectionValues {
  return {
    key: nextKey(),
    name,
    questionCount: '',
    topics: '',
    easy: '',
    medium: '',
    hard: '',
    marksPerQuestion: '',
    durationMinutes: '',
    minimumScore: '',
  };
}

/** A new template: nothing chosen, one blank section. */
export function emptyTemplate(): TemplateValues {
  return {
    name: '',
    categoryId: null,
    examLevelId: null,
    templateType: null,
    durationMinutes: '',
    navigationMode: null,
    negativeEnabled: false,
    negativeMarks: '',
    passPercentage: '',
    progressionType: 'NONE',
    progressionValue: '',
    ...resumeValues(DEFAULT_RESUME_POLICY),
    ...proctoringValues(DEFAULT_PROCTORING_POLICY),
    ...rulesValues(null),
    ...scoringValues(DEFAULT_SCORING_CONFIG),
    sections: [emptySection()],
  };
}

/** The backend's starting sections for a level (Level 1: 7 sections of 5 questions), if any. */
export function levelDefault(
  options: Pick<ExamTemplateOptions, 'defaults'>,
  examLevelId: string | null,
): TemplateLevelDefault | null {
  return options.defaults.find((entry) => entry.examLevelId === examLevelId) ?? null;
}

export function defaultSections(entry: TemplateLevelDefault): SectionValues[] {
  return Array.from({ length: entry.sectionCount }, (_, index) => ({
    ...emptySection(`Section ${String(index + 1)}`),
    questionCount: String(entry.questionsPerSection),
  }));
}

const numberText = (value: number | null) => (value === null ? '' : String(value));

/** The form fields of a resume policy. */
function resumeValues(policy: ResumePolicy) {
  return {
    resumeEnabled: policy.enabled,
    maxResumes: String(policy.maxResumes),
    allowNewTabResume: policy.allowNewTabResume,
    allowBrowserRestart: policy.allowBrowserRestart,
  };
}

/** The form fields of the scoring configuration. */
function scoringValues(config: ScoringConfig) {
  return {
    scorePrecision: String(config.scorePrecision),
    percentagePrecision: String(config.percentagePrecision),
    allowNegativeScores: config.allowNegativeScores,
    multipleChoice: config.multipleChoice ?? ('' as const),
    sectionMinPercent: numberText(config.sectionMinimumPercentage),
    tieBreakers: config.tieBreakers,
    nextLevel: config.qualification.nextLevel ?? '',
    scoringSections: config.sections,
  };
}

/** A level code the way the backend stores it: "level 2" and "Level-2" both become LEVEL_2. */
export function normalizeLevelCode(text: string): string {
  return text
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
}

/** The form fields of a proctoring policy. */
function proctoringValues(policy: ProctoringPolicy) {
  return {
    proctorEnabled: policy.enabled,
    maxViolations: String(policy.maxViolations),
    flagAfter: String(policy.flagAfter),
    proctorAction: policy.action,
  };
}

/** The form filled from a version returned by the backend. */
export function valuesFromTemplate(template: ExamTemplate): TemplateValues {
  return {
    name: template.name,
    categoryId: template.categoryId,
    examLevelId: template.examLevelId,
    templateType: template.templateType,
    durationMinutes: String(template.durationMinutes),
    navigationMode: template.navigationMode,
    negativeEnabled: template.negativeMarking.enabled,
    negativeMarks: numberText(template.negativeMarking.marksPerWrongAnswer),
    passPercentage: numberText(template.passing.overallPercentage),
    progressionType: template.progression.type,
    progressionValue: numberText(template.progression.value),
    ...resumeValues(template.resumePolicy ?? DEFAULT_RESUME_POLICY),
    ...proctoringValues(template.proctoringPolicy ?? DEFAULT_PROCTORING_POLICY),
    ...rulesValues(template.violationRules),
    ...scoringValues(template.scoringConfig ?? DEFAULT_SCORING_CONFIG),
    sections: template.sections.map((section) => ({
      key: nextKey(),
      name: section.name,
      questionCount: String(section.questionCount),
      topics: section.topics.join(', '),
      easy: numberText(section.difficultyMix?.easy ?? null),
      medium: numberText(section.difficultyMix?.medium ?? null),
      hard: numberText(section.difficultyMix?.hard ?? null),
      marksPerQuestion: String(section.marksPerQuestion),
      durationMinutes: numberText(section.durationMinutes),
      minimumScore: numberText(section.minimumScore),
    })),
  };
}

/** A whole number written with digits only; anything else is not a number. */
export function parseWhole(text: string): number {
  return /^\d{1,9}$/.test(text.trim()) ? Number(text.trim()) : Number.NaN;
}

/** A non-negative number with at most two decimals. */
export function parseDecimal(text: string): number {
  return /^\d{1,9}(\.\d{1,2})?$/.test(text.trim()) ? Number(text.trim()) : Number.NaN;
}

export function parseTopics(text: string): string[] {
  return text
    .split(',')
    .map((topic) => topic.trim())
    .filter((topic) => topic !== '');
}

const blank = (text: string) => text.trim() === '';
const round2 = (value: number) => Math.round(value * 100) / 100;

/** Live totals of the sections whose numbers are valid; an invalid entry adds nothing. */
export function sectionTotals(sections: readonly SectionValues[]) {
  let totalQuestions = 0;
  let totalMarks = 0;
  for (const section of sections) {
    const questions = parseWhole(section.questionCount);
    if (Number.isNaN(questions)) continue;
    totalQuestions += questions;
    const marks = parseDecimal(section.marksPerQuestion);
    if (!Number.isNaN(marks)) totalMarks += questions * marks;
  }
  return { totalQuestions, totalMarks: round2(totalMarks) };
}

function sectionErrors(
  section: SectionValues,
  at: string,
  overallDuration: number,
  limits: TemplateLimits,
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (blank(section.name)) errors[`${at}.name`] = 'Enter a section name.';
  else if (section.name.trim().length > limits.sectionName) {
    errors[`${at}.name`] = `Use ${String(limits.sectionName)} characters or fewer.`;
  }

  const questions = parseWhole(section.questionCount);
  if (blank(section.questionCount)) {
    errors[`${at}.questionCount`] = 'Enter the number of questions.';
  } else if (Number.isNaN(questions) || questions < 1) {
    errors[`${at}.questionCount`] = 'Enter a whole number of 1 or more.';
  } else if (questions > limits.maxQuestionsPerSection) {
    errors[`${at}.questionCount`] =
      `A section can have at most ${String(limits.maxQuestionsPerSection)} questions.`;
  }

  const topics = parseTopics(section.topics);
  const seen = new Set<string>();
  if (topics.length > limits.maxTopicsPerSection) {
    errors[`${at}.topics`] = `List at most ${String(limits.maxTopicsPerSection)} topics.`;
  } else if (topics.some((topic) => topic.length > limits.topicName)) {
    errors[`${at}.topics`] = `A topic can have at most ${String(limits.topicName)} characters.`;
  } else {
    for (const topic of topics) {
      if (seen.has(topic.toLowerCase())) {
        errors[`${at}.topics`] = `The topic "${topic}" is listed twice.`;
        break;
      }
      seen.add(topic.toLowerCase());
    }
  }

  const mixTexts = [section.easy, section.medium, section.hard];
  if (mixTexts.some((text) => !blank(text))) {
    const mix = mixTexts.map(parseWhole);
    if (mixTexts.some(blank)) {
      errors[`${at}.difficultyMix`] =
        'Enter all three difficulty counts (use 0 where none are needed), or leave all three blank.';
    } else if (mix.some(Number.isNaN)) {
      errors[`${at}.difficultyMix`] = 'Enter whole numbers of 0 or more.';
    } else if (!Number.isNaN(questions)) {
      const sum = mix.reduce((total, value) => total + value, 0);
      if (sum !== questions) {
        errors[`${at}.difficultyMix`] =
          `Easy, medium and hard add up to ${String(sum)}, but the section has ${String(questions)} questions.`;
      }
    }
  }

  const marks = parseDecimal(section.marksPerQuestion);
  if (blank(section.marksPerQuestion)) {
    errors[`${at}.marksPerQuestion`] = 'Enter the marks for each question.';
  } else if (Number.isNaN(marks) || marks <= 0) {
    errors[`${at}.marksPerQuestion`] = 'Enter a number above 0 with at most two decimals.';
  } else if (marks > limits.maxMarksPerQuestion) {
    errors[`${at}.marksPerQuestion`] =
      `A question can carry at most ${String(limits.maxMarksPerQuestion)} marks.`;
  }

  if (!blank(section.durationMinutes)) {
    const duration = parseWhole(section.durationMinutes);
    if (Number.isNaN(duration) || duration < 1) {
      errors[`${at}.durationMinutes`] = 'Enter whole minutes of 1 or more, or leave it blank.';
    } else if (!Number.isNaN(overallDuration) && duration > overallDuration) {
      errors[`${at}.durationMinutes`] = 'A section cannot be longer than the whole exam.';
    }
  }

  if (!blank(section.minimumScore)) {
    const minimum = parseDecimal(section.minimumScore);
    const sectionMarks = round2(questions * marks);
    if (Number.isNaN(minimum)) {
      errors[`${at}.minimumScore`] = 'Enter a number of 0 or more with at most two decimals.';
    } else if (!Number.isNaN(sectionMarks) && minimum > sectionMarks) {
      errors[`${at}.minimumScore`] =
        `The minimum score cannot be higher than the section's ${String(sectionMarks)} marks.`;
    }
  }
  return errors;
}

/** Every problem that stops a save. Mirrors the backend's rules; the backend still decides. */
export function validateTemplate(
  values: TemplateValues,
  limits: TemplateLimits = FALLBACK_LIMITS,
): FieldErrors {
  const errors: Record<string, string> = {};
  if (blank(values.name)) errors.name = 'Enter a template name.';
  else if (values.name.trim().length > limits.name) {
    errors.name = `Use ${String(limits.name)} characters or fewer.`;
  }
  if (!values.categoryId) errors.categoryId = 'Choose an exam category.';
  if (!values.examLevelId) errors.examLevelId = 'Choose an exam level.';
  if (!values.templateType) errors.templateType = 'Choose practice or actual exam.';

  const duration = parseWhole(values.durationMinutes);
  if (blank(values.durationMinutes)) errors.durationMinutes = 'Enter the exam duration.';
  else if (Number.isNaN(duration) || duration < 1) {
    errors.durationMinutes = 'Enter whole minutes of 1 or more.';
  } else if (duration > limits.maxDurationMinutes) {
    errors.durationMinutes = `An exam can last at most ${String(limits.maxDurationMinutes)} minutes.`;
  }
  if (!values.navigationMode) errors.navigationMode = 'Choose how students move between sections.';
  if (values.resumeEnabled) {
    const resumes = parseWhole(values.maxResumes);
    if (blank(values.maxResumes)) errors.maxResumes = 'Enter how many times a student may resume.';
    else if (Number.isNaN(resumes) || resumes < 0 || resumes > MAX_RESUMES_LIMIT) {
      errors.maxResumes = `Enter a whole number from 0 to ${String(MAX_RESUMES_LIMIT)}.`;
    }
  }

  if (values.proctorMode === 'CUSTOM') Object.assign(errors, validateRules(values));
  else if (values.proctorEnabled) {
    const max = parseWhole(values.maxViolations);
    const flag = parseWhole(values.flagAfter);
    if (blank(values.maxViolations)) errors.maxViolations = 'Enter the number of violations.';
    else if (Number.isNaN(max) || max < 1 || max > MAX_VIOLATIONS_LIMIT) {
      errors.maxViolations = `Enter a whole number from 1 to ${String(MAX_VIOLATIONS_LIMIT)}.`;
    }
    if (blank(values.flagAfter)) errors.flagAfter = 'Enter after how many violations to flag.';
    else if (Number.isNaN(flag) || flag < 1)
      errors.flagAfter = 'Enter a whole number of 1 or more.';
    else if (errors.maxViolations === undefined && flag > max) {
      errors.flagAfter = 'Flagging cannot start after the limit. Enter a number up to the limit.';
    }
  }

  for (const [field, label] of [
    ['scorePrecision', 'score'],
    ['percentagePrecision', 'percentage'],
  ] as const) {
    const digits = parseWhole(values[field]);
    if (blank(values[field])) errors[field] = `Enter the decimals kept for the ${label}.`;
    else if (Number.isNaN(digits) || digits > MAX_PRECISION) {
      errors[field] = `Enter a whole number from 0 to ${String(MAX_PRECISION)}.`;
    }
  }
  if (!blank(values.sectionMinPercent)) {
    const minimum = parseDecimal(values.sectionMinPercent);
    if (Number.isNaN(minimum) || minimum > 100) {
      errors.sectionMinPercent = 'Enter a percentage from 0 to 100 with at most two decimals.';
    }
  }
  if (!blank(values.nextLevel)) {
    const code = normalizeLevelCode(values.nextLevel);
    if (!/^[A-Z][A-Z0-9_]*$/.test(code) || code.length > NEXT_LEVEL_MAX_LENGTH) {
      errors.nextLevel = `Use letters, numbers and spaces, starting with a letter (at most ${String(NEXT_LEVEL_MAX_LENGTH)} characters), for example "Level 2".`;
    }
  }

  if (values.sections.length === 0) errors.sections = 'Add at least one section.';
  else if (values.sections.length > limits.maxSections) {
    errors.sections = `A template can have at most ${String(limits.maxSections)} sections.`;
  }
  values.sections.forEach((section, index) => {
    Object.assign(errors, sectionErrors(section, `sections.${String(index)}`, duration, limits));
  });

  if (values.negativeEnabled) {
    const penalty = parseDecimal(values.negativeMarks);
    if (blank(values.negativeMarks)) {
      errors.negativeMarks = 'Enter the marks deducted for each wrong answer.';
    } else if (Number.isNaN(penalty) || penalty <= 0) {
      errors.negativeMarks = 'Enter a number above 0 with at most two decimals.';
    } else if (penalty > limits.maxMarksPerQuestion) {
      errors.negativeMarks = `The penalty can be at most ${String(limits.maxMarksPerQuestion)} marks.`;
    }
  }

  if (!blank(values.passPercentage)) {
    const percentage = parseDecimal(values.passPercentage);
    if (Number.isNaN(percentage) || percentage > 100) {
      errors.passPercentage = 'Enter a percentage from 0 to 100 with at most two decimals.';
    }
  }

  if (values.progressionType === 'RANK') {
    const rank = parseWhole(values.progressionValue);
    if (Number.isNaN(rank) || rank < 1) {
      errors.progressionValue = 'Enter the qualifying rank as a whole number of 1 or more.';
    }
  }
  if (values.progressionType === 'PERCENTILE') {
    const percentile = parseDecimal(values.progressionValue);
    if (Number.isNaN(percentile) || percentile <= 0 || percentile > 100) {
      errors.progressionValue = 'Enter a percentile above 0 and up to 100.';
    }
  }
  return errors;
}

const optionalWhole = (text: string) => (blank(text) ? null : parseWhole(text));
const optionalDecimal = (text: string) => (blank(text) ? null : parseDecimal(text));

function toSection(section: SectionValues): TemplateSectionInput {
  const hasMix = [section.easy, section.medium, section.hard].some((text) => !blank(text));
  return {
    name: section.name.trim(),
    questionCount: parseWhole(section.questionCount),
    topics: parseTopics(section.topics),
    difficultyMix: hasMix
      ? {
          easy: parseWhole(section.easy),
          medium: parseWhole(section.medium),
          hard: parseWhole(section.hard),
        }
      : null,
    marksPerQuestion: parseDecimal(section.marksPerQuestion),
    durationMinutes: optionalWhole(section.durationMinutes),
    minimumScore: optionalDecimal(section.minimumScore),
  };
}

/**
 * The request body. Call only with values `validateTemplate` accepted. It holds exactly the
 * fields of the backend schema: no status, version or validation result is ever sent.
 */
export function toConfiguration(
  values: TemplateValues,
  /** Whether the caller may change violation rules (Portal Admins); otherwise they are not sent. */
  options: { rules?: boolean } = {},
): TemplateConfiguration {
  const custom = values.proctorMode === 'CUSTOM';
  const rules = options.rules ?? true;
  return {
    name: values.name.trim(),
    categoryId: values.categoryId ?? '',
    examLevelId: values.examLevelId ?? '',
    templateType: values.templateType ?? 'PRACTICE',
    durationMinutes: parseWhole(values.durationMinutes),
    navigationMode: values.navigationMode ?? 'FREE',
    negativeMarking: {
      enabled: values.negativeEnabled,
      marksPerWrongAnswer: values.negativeEnabled ? parseDecimal(values.negativeMarks) : null,
    },
    passing: { overallPercentage: optionalDecimal(values.passPercentage) },
    progression: {
      type: values.progressionType,
      value:
        values.progressionType === 'NONE'
          ? null
          : values.progressionType === 'RANK'
            ? parseWhole(values.progressionValue)
            : parseDecimal(values.progressionValue),
    },
    resumePolicy: {
      enabled: values.resumeEnabled,
      maxResumes: values.resumeEnabled ? parseWhole(values.maxResumes) : 0,
      allowNewTabResume: values.allowNewTabResume,
      allowBrowserRestart: values.allowBrowserRestart,
      timerContinuesWhileOffline: true,
    },
    proctoringPolicy: custom
      ? null
      : {
          enabled: values.proctorEnabled,
          maxViolations: values.proctorEnabled
            ? parseWhole(values.maxViolations)
            : DEFAULT_PROCTORING_POLICY.maxViolations,
          flagAfter: values.proctorEnabled
            ? parseWhole(values.flagAfter)
            : DEFAULT_PROCTORING_POLICY.flagAfter,
          action: values.proctorAction,
        },
    ...(rules ? { violationRules: custom ? toViolationRules(values) : null } : {}),
    scoringConfig: {
      scorePrecision: parseWhole(values.scorePrecision),
      percentagePrecision: parseWhole(values.percentagePrecision),
      allowNegativeScores: values.allowNegativeScores,
      multipleChoice: values.multipleChoice === '' ? null : values.multipleChoice,
      sectionMinimumPercentage: optionalDecimal(values.sectionMinPercent),
      tieBreakers: values.tieBreakers,
      qualification: {
        nextLevel: blank(values.nextLevel) ? null : normalizeLevelCode(values.nextLevel),
      },
      sections: values.scoringSections,
    },
    sections: values.sections.map(toSection),
  };
}

/** True when the two forms would send the same configuration (section keys are ignored). */
export function sameValues(a: TemplateValues, b: TemplateValues): boolean {
  const comparable = (values: TemplateValues) =>
    JSON.stringify({
      ...values,
      sections: values.sections.map((section) => ({ ...section, key: '' })),
      ruleEvents: values.ruleEvents.map((event) => ({ ...event, key: '' })),
      ruleThresholds: values.ruleThresholds.map((threshold) => ({ ...threshold, key: '' })),
    });
  return comparable(a) === comparable(b);
}

/** Maps a backend field path (request body) to the form's field path. */
export function toFormField(field: string): string {
  const rule = ruleFormField(field);
  if (rule !== null) return rule;
  if (field.startsWith('negativeMarking')) return 'negativeMarks';
  if (field.startsWith('passing')) return 'passPercentage';
  if (field.startsWith('progression')) return 'progressionValue';
  if (field.startsWith('resumePolicy')) return 'maxResumes';
  if (field === 'proctoringPolicy.flagAfter') return 'flagAfter';
  if (field.startsWith('proctoringPolicy')) return 'maxViolations';
  if (field === 'scoringConfig.scorePrecision') return 'scorePrecision';
  if (field === 'scoringConfig.percentagePrecision') return 'percentagePrecision';
  if (field === 'scoringConfig.sectionMinimumPercentage') return 'sectionMinPercent';
  if (field.startsWith('scoringConfig.qualification')) return 'nextLevel';
  if (field.startsWith('scoringConfig.tieBreakers')) return 'tieBreakers';
  if (field.startsWith('scoringConfig')) return 'scorePrecision';
  const section = /^sections\.(\d+)\.(\w+)/.exec(field);
  if (section) return `sections.${section[1] ?? '0'}.${section[2] ?? ''}`;
  return field.startsWith('sections') ? 'sections' : field;
}

const KNOWN_FIELDS = new Set([
  'name',
  'categoryId',
  'examLevelId',
  'templateType',
  'durationMinutes',
  'navigationMode',
  'negativeMarks',
  'passPercentage',
  'progressionValue',
  'maxResumes',
  'maxViolations',
  'flagAfter',
  'scorePrecision',
  'percentagePrecision',
  'sectionMinPercent',
  'nextLevel',
  'sections',
]);
const SECTION_FIELDS = new Set([
  'name',
  'questionCount',
  'topics',
  'difficultyMix',
  'marksPerQuestion',
  'durationMinutes',
  'minimumScore',
]);

/** True when the form has a control for this path, so the summary can link to it. */
export function isFormField(path: string, sectionCount: number, rules?: RulesValues): boolean {
  if (rules && isRuleField(path, rules)) return true;
  const section = /^sections\.(\d+)\.(\w+)$/.exec(path);
  if (section) return Number(section[1]) < sectionCount && SECTION_FIELDS.has(section[2] ?? '');
  return KNOWN_FIELDS.has(path);
}

const OWN_COPY: Readonly<Record<string, string>> = {
  categoryId: 'This category is not available. Choose a category from the list.',
  examLevelId: 'This level is not available. Choose a level from the list.',
};

export interface ServerErrors {
  /** Problems the backend tied to a field of the form. */
  readonly fields: FieldErrors;
  /** Problems without a field, or for a field the form does not have. */
  readonly general: readonly string[];
}

/**
 * Field-level problems from a failed save, validation or publication. The backend writes these
 * messages for administrators (docs/exam-templates-api.md); schema-level wording such as
 * "is not a known category" is replaced with the screen's own copy.
 */
export function serverErrors(
  error: unknown,
  sectionCount: number,
  rules?: RulesValues,
): ServerErrors {
  const apiError: ApiError = normalizeApiError(error);
  const fields: Record<string, string> = {};
  const general: string[] = [];
  for (const { field, issue } of apiError.fieldErrors) {
    const path = toFormField(field);
    const message = /^[a-z]/.test(issue)
      ? (OWN_COPY[path] ?? 'This value is not accepted.')
      : issue;
    if (isFormField(path, sectionCount, rules)) fields[path] ??= message;
    else if (issue !== '') general.push(issue);
  }
  return { fields, general };
}

const SECTION_FIELD_LABEL: Readonly<Record<string, string>> = {
  name: 'Section name',
  questionCount: 'Question count',
  topics: 'Topics',
  difficultyMix: 'Difficulty mix',
  marksPerQuestion: 'Marks per question',
  durationMinutes: 'Section duration',
  minimumScore: 'Minimum score',
};
const FIELD_LABEL: Readonly<Record<string, string>> = {
  name: 'Template name',
  categoryId: 'Exam category',
  examLevelId: 'Exam level',
  templateType: 'Template type',
  durationMinutes: 'Exam duration',
  navigationMode: 'Navigation',
  negativeMarks: 'Negative marking penalty',
  passPercentage: 'Overall passing percentage',
  progressionValue: 'Progression requirement',
  maxResumes: 'Maximum resumes',
  maxViolations: 'Violation limit',
  flagAfter: 'Flag for review after',
  scorePrecision: 'Score decimals',
  percentagePrecision: 'Percentage decimals',
  sectionMinPercent: 'Section minimum percentage',
  nextLevel: 'Next level',
  sections: 'Sections',
};

/** A readable name for a field path, e.g. "Section 2: Question count". */
export function fieldLabel(path: string): string {
  const rule = ruleFieldLabel(path);
  if (rule !== null) return rule;
  const section = /^sections\.(\d+)\.(\w+)$/.exec(path);
  if (section) {
    return `Section ${String(Number(section[1]) + 1)}: ${SECTION_FIELD_LABEL[section[2] ?? ''] ?? 'Value'}`;
  }
  return FIELD_LABEL[path] ?? 'Template';
}

/** DOM id of the control for a field path; the error summary focuses it. */
export function fieldId(path: string): string {
  return `exam-template-${path.replace(/\./g, '-')}`;
}

/** Sorted the way the form is laid out, so the summary reads top to bottom. */
export function orderedErrors(errors: FieldErrors): [string, string][] {
  const rank = (path: string) => {
    const section = /^sections\.(\d+)\.(\w+)$/.exec(path);
    if (section) {
      return 1000 + Number(section[1]) * 10 + [...SECTION_FIELDS].indexOf(section[2] ?? '');
    }
    const order = ['name', 'categoryId', 'examLevelId', 'templateType', 'sections'];
    const late = [
      'durationMinutes',
      'navigationMode',
      'maxResumes',
      'maxViolations',
      'flagAfter',
      'scorePrecision',
      'percentagePrecision',
      'sectionMinPercent',
      'nextLevel',
      'negativeMarks',
      'passPercentage',
    ];
    if (order.includes(path)) return order.indexOf(path);
    return late.includes(path) ? 5000 + late.indexOf(path) : 6000;
  };
  return Object.entries(errors).sort(([a], [b]) => rank(a) - rank(b));
}
