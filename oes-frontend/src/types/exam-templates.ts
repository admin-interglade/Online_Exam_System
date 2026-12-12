/**
 * Exam template models (oes-backend docs/exam-templates-api.md). A template has numbered
 * versions; a version's status is NOT an exam's status (`types/student-categories.ts`).
 */

export type TemplateType = 'PRACTICE' | 'ACTUAL';
export type NavigationMode = 'FREE' | 'LOCKED_SEQUENTIAL';
export type ProgressionType = 'NONE' | 'RANK' | 'PERCENTILE';
export type Difficulty = 'EASY' | 'MEDIUM' | 'HARD';

/**
 * `DRAFT` and `PUBLISHED` today. Kept open so a status the backend adds later is shown as
 * returned instead of breaking the screen; what the user may do comes from `allowedActions`.
 */
export type TemplateVersionStatus = string;

export interface TemplateRef {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
}

export interface TemplateLevelRef extends TemplateRef {
  readonly sequence: number;
}

/** Decided by the backend for the version in the response. */
export interface TemplateAllowedActions {
  readonly edit: boolean;
  readonly validate: boolean;
  readonly publish: boolean;
  readonly createVersion: boolean;
}

export interface DifficultyMix {
  readonly easy: number;
  readonly medium: number;
  readonly hard: number;
}

/** One section as it is sent. Array order is the section order. */
export interface TemplateSectionInput {
  readonly name: string;
  readonly questionCount: number;
  /** Empty: any topic. */
  readonly topics: readonly string[];
  /** `null`: any difficulty. */
  readonly difficultyMix: DifficultyMix | null;
  readonly marksPerQuestion: number;
  readonly durationMinutes: number | null;
  /** Section cut-off in marks. */
  readonly minimumScore: number | null;
}

export interface TemplateSection extends TemplateSectionInput {
  readonly id: string;
  readonly position: number;
}

/** The whole configuration of a draft version (POST and PUT body). */
export interface TemplateConfiguration {
  readonly name: string;
  readonly categoryId: string;
  readonly examLevelId: string;
  readonly templateType: TemplateType;
  readonly durationMinutes: number;
  readonly navigationMode: NavigationMode;
  readonly negativeMarking: {
    readonly enabled: boolean;
    readonly marksPerWrongAnswer: number | null;
  };
  readonly passing: { readonly overallPercentage: number | null };
  readonly progression: { readonly type: ProgressionType; readonly value: number | null };
  readonly sections: readonly TemplateSectionInput[];
}

export interface ValidationShortfall {
  /** `null`: the section has no difficulty mix. */
  readonly difficulty: Difficulty | null;
  readonly topics: readonly string[];
  readonly required: number;
  readonly available: number;
  readonly missing: number;
}

export interface SectionAvailability {
  readonly position: number;
  readonly name: string;
  readonly requiredCount: number;
  readonly availableCount: number;
  readonly missingCount: number;
  readonly shortfalls: readonly ValidationShortfall[];
}

export interface ValidationIssue {
  /** Request field path (`sections.0.topics`), or null when no single field is at fault. */
  readonly field: string | null;
  readonly message: string;
}

/** The backend's question bank check. The only source of availability counts. */
export interface TemplateValidation {
  readonly status: 'PASSED' | 'FAILED';
  readonly publishable: boolean;
  readonly validatedAt: string;
  readonly sections: readonly SectionAvailability[];
  readonly errors: readonly ValidationIssue[];
}

export interface TemplateVersionSummary {
  /** Identifies this version; an exam follows a version through it. */
  readonly versionId: string;
  readonly version: number;
  readonly status: TemplateVersionStatus;
  readonly publishedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Exams that follow this version. */
  readonly examCount: number;
}

/** One version of a template. */
export interface ExamTemplate {
  readonly id: string;
  readonly versionId: string;
  readonly version: number;
  readonly status: TemplateVersionStatus;
  readonly latestVersion: number;
  readonly publishedVersion: number | null;
  readonly name: string;
  readonly categoryId: string;
  readonly category: TemplateRef;
  readonly examLevelId: string;
  readonly level: TemplateLevelRef;
  readonly templateType: TemplateType;
  readonly durationMinutes: number;
  readonly navigationMode: NavigationMode;
  readonly negativeMarking: TemplateConfiguration['negativeMarking'];
  readonly passing: TemplateConfiguration['passing'];
  readonly progression: TemplateConfiguration['progression'];
  readonly sections: readonly TemplateSection[];
  readonly totalQuestions: number;
  readonly totalMarks: number;
  readonly validation: TemplateValidation | null;
  readonly publishedAt: string | null;
  readonly createdAt: string;
  /** Sent back as `expectedUpdatedAt`; a stale value is a 409. */
  readonly updatedAt: string;
  readonly versions: readonly TemplateVersionSummary[];
  readonly allowedActions: TemplateAllowedActions;
}

/** A template with its latest version, as the list shows it. */
export interface ExamTemplateSummary {
  readonly id: string;
  readonly name: string;
  readonly category: TemplateRef;
  readonly level: TemplateLevelRef;
  readonly templateType: TemplateType;
  readonly version: number;
  readonly status: TemplateVersionStatus;
  readonly publishedVersion: number | null;
  readonly sectionCount: number;
  readonly totalQuestions: number;
  readonly durationMinutes: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly allowedActions: TemplateAllowedActions;
}

export interface TemplateLimits {
  readonly name: number;
  readonly sectionName: number;
  readonly maxSections: number;
  readonly maxQuestionsPerSection: number;
  readonly maxTopicsPerSection: number;
  readonly topicName: number;
  readonly maxDurationMinutes: number;
  readonly maxMarksPerQuestion: number;
}

export interface TemplateLevelDefault {
  readonly examLevelId: string;
  readonly sectionCount: number;
  readonly questionsPerSection: number;
}

export interface ExamTemplateOptions {
  readonly categories: readonly { readonly id: string; readonly name: string }[];
  readonly levels: readonly {
    readonly id: string;
    readonly name: string;
    readonly code: string;
    readonly sequence: number;
  }[];
  readonly templateTypes: readonly TemplateType[];
  readonly navigationModes: readonly NavigationMode[];
  readonly statuses: readonly TemplateVersionStatus[];
  readonly progressionTypes: readonly ProgressionType[];
  /** Topics carried by approved, active questions. */
  readonly topics: readonly string[];
  readonly defaults: readonly TemplateLevelDefault[];
  readonly limits: TemplateLimits;
}

export type TemplateSortField = 'name' | 'createdAt' | 'updatedAt';

export interface ExamTemplateListQuery {
  readonly q: string;
  readonly categoryId: string | null;
  readonly examLevelId: string | null;
  readonly templateType: TemplateType | null;
  readonly status: TemplateVersionStatus | null;
  readonly page: number;
  readonly pageSize: number;
  readonly sort: { readonly field: TemplateSortField; readonly direction: 'asc' | 'desc' };
}

export interface ExamTemplatePage {
  readonly items: readonly ExamTemplateSummary[];
  readonly page: {
    readonly page: number;
    readonly pageSize: number;
    readonly totalItems: number;
    readonly totalPages: number;
  };
}

/**
 * A published, actual template version an exam may follow (GET `/usable-versions`): the picker's
 * options for an exam of one category and level.
 */
export interface UsableTemplateVersion {
  readonly versionId: string;
  readonly templateId: string;
  readonly version: number;
  readonly name: string;
  readonly durationMinutes: number;
  readonly sectionCount: number;
  readonly totalQuestions: number;
  readonly publishedAt: string | null;
  /** Exams that already follow this version. */
  readonly examCount: number;
}
