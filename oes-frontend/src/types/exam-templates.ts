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

/**
 * What a student may do when an attempt is interrupted (docs/exam-recovery-api.md). Captured per
 * attempt when it starts. The clock never pauses while a student is offline, so
 * `timerContinuesWhileOffline` is always true.
 */
export interface ResumePolicy {
  readonly enabled: boolean;
  readonly maxResumes: number;
  readonly allowNewTabResume: boolean;
  readonly allowBrowserRestart: boolean;
  readonly timerContinuesWhileOffline: true;
}

export const MAX_RESUMES_LIMIT = 20;

/** The built-in policy, used when a template has none and the organization sets none. */
export const DEFAULT_RESUME_POLICY: ResumePolicy = {
  enabled: true,
  maxResumes: 5,
  allowNewTabResume: true,
  allowBrowserRestart: true,
  timerContinuesWhileOffline: true,
};

/** What a proctoring violation count leads to (docs/exam-submission-api.md). */
export type ProctoringAction = 'WARN' | 'FLAG_FOR_REVIEW' | 'FORCE_SUBMIT';

/**
 * When violations are flagged for review or end the attempt. The server counts the violations
 * from the events it stored, never from the browser. Captured per attempt when it starts.
 */
export interface ProctoringPolicy {
  readonly enabled: boolean;
  readonly maxViolations: number;
  readonly flagAfter: number;
  readonly action: ProctoringAction;
}

export const PROCTORING_ACTIONS: readonly ProctoringAction[] = [
  'WARN',
  'FLAG_FOR_REVIEW',
  'FORCE_SUBMIT',
];
export const MAX_VIOLATIONS_LIMIT = 50;

/** The built-in policy, used when a template has none and the organization sets none. */
export const DEFAULT_PROCTORING_POLICY: ProctoringPolicy = {
  enabled: true,
  maxViolations: 5,
  flagAfter: 3,
  action: 'FLAG_FOR_REVIEW',
};

/**
 * Configurable violation rules (docs/proctoring-rules-api.md): a weight per event type taken off
 * the integrity score (100 at the start), which types count as violations, and thresholds that
 * act once per attempt. Configured by Portal Admins; they replace the simple policy when set.
 */
export type ViolationRuleAction =
  'WARN' | 'FINAL_WARNING' | 'FLAG_FOR_REVIEW' | 'PAUSE' | 'AUTO_SUBMIT';
/** From the mildest to the harshest. */
export const VIOLATION_RULE_ACTIONS: readonly ViolationRuleAction[] = [
  'WARN',
  'FINAL_WARNING',
  'FLAG_FOR_REVIEW',
  'PAUSE',
  'AUTO_SUBMIT',
];
export type ViolationRuleMetric = 'EVENT_COUNT' | 'VIOLATION_COUNT' | 'SCORE_AT_OR_BELOW';
export const VIOLATION_RULE_METRICS: readonly ViolationRuleMetric[] = [
  'EVENT_COUNT',
  'VIOLATION_COUNT',
  'SCORE_AT_OR_BELOW',
];
/** The event types the runner records (browser events and webcam/audio detections). */
export const RULE_EVENT_TYPES = [
  'TAB_SWITCH',
  'WINDOW_BLUR',
  'FULLSCREEN_EXIT',
  'COPY_PASTE',
  'RIGHT_CLICK',
  'KEYBOARD_SHORTCUT',
  'WINDOW_RESIZE',
  'PAGE_RELOAD',
  'MULTIPLE_DISPLAYS',
  'CAMERA_DENIED',
  'CAMERA_LOST',
  'NETWORK_LOST',
  'NETWORK_DISCONNECTED',
  'NETWORK_RECONNECTED',
  'AUDIO_ACTIVITY',
  'NO_FACE',
  'MULTIPLE_FACES',
  'FACE_TURNED_AWAY',
  'FACE_MISMATCH',
  'OTHER',
] as const;
export type RuleEventType = (typeof RULE_EVENT_TYPES)[number];
export const MAX_RULE_COUNT = 200;
export const MAX_RULE_THRESHOLDS = 20;
export const MAX_RULE_MESSAGE = 200;

export interface ViolationRuleEvent {
  readonly eventType: RuleEventType;
  /** Points taken off the integrity score per event, 0 to 100 (two decimals). */
  readonly weight: number;
  readonly countsAsViolation: boolean;
}

export interface ViolationThreshold {
  /** Stable id: each threshold acts at most once per attempt. */
  readonly id: string;
  readonly metric: ViolationRuleMetric;
  /** EVENT_COUNT only. */
  readonly eventType?: RuleEventType;
  /** A count (1 to 200) or, for SCORE_AT_OR_BELOW, a score (0 to 99.99). */
  readonly value: number;
  readonly action: ViolationRuleAction;
  /** What the student is told; the default wording for the action when absent. */
  readonly message?: string;
}

export interface ViolationRules {
  readonly enabled: boolean;
  readonly events: readonly ViolationRuleEvent[];
  readonly thresholds: readonly ViolationThreshold[];
}

/** How ties in the ranking are broken (docs/exam-evaluation-api.md); empty = ties share a rank. */
export type TieBreaker =
  'MORE_CORRECT' | 'FEWER_INCORRECT' | 'HIGHER_SECTION_SCORE' | 'EARLIER_SUBMISSION';

export const TIE_BREAKERS: readonly TieBreaker[] = [
  'MORE_CORRECT',
  'FEWER_INCORRECT',
  'HIGHER_SECTION_SCORE',
  'EARLIER_SUBMISSION',
];

export type MultipleChoiceScoring = 'ALL_OR_NOTHING' | 'PARTIAL_MARKING';
export const MULTIPLE_CHOICE_SCORING: readonly MultipleChoiceScoring[] = [
  'ALL_OR_NOTHING',
  'PARTIAL_MARKING',
];

/**
 * How the evaluation workers score the exam (docs/exam-evaluation-api.md). Rounding happens only
 * when scores and percentages are stored. `sections` (per-section marking overrides) is kept as
 * the server sent it: this form does not edit it, but saving never drops it.
 */
export interface ScoringConfig {
  readonly scorePrecision: number;
  readonly percentagePrecision: number;
  readonly allowNegativeScores: boolean;
  readonly multipleChoice: MultipleChoiceScoring | null;
  readonly sectionMinimumPercentage: number | null;
  readonly tieBreakers: readonly TieBreaker[];
  readonly qualification: { readonly nextLevel: string | null };
  readonly sections: readonly Readonly<Record<string, unknown>>[];
}

export const MAX_PRECISION = 4;
export const NEXT_LEVEL_MAX_LENGTH = 40;

/** The built-in scoring, used when a template has none. */
export const DEFAULT_SCORING_CONFIG: ScoringConfig = {
  scorePrecision: 2,
  percentagePrecision: 2,
  allowNegativeScores: false,
  multipleChoice: null,
  sectionMinimumPercentage: null,
  tieBreakers: [],
  qualification: { nextLevel: null },
  sections: [],
};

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
  readonly resumePolicy: ResumePolicy;
  /** Null when the template uses violation rules instead. */
  readonly proctoringPolicy: ProctoringPolicy | null;
  /** Portal Admins only. Omitted: unchanged; null: none (the simple policy applies). */
  readonly violationRules?: ViolationRules | null;
  readonly scoringConfig: ScoringConfig;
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
  /** Null: the template sets none, the organization setting or the built-in policy applies. */
  readonly resumePolicy: ResumePolicy | null;
  /** Null: the template sets none, the organization setting or the built-in policy applies. */
  readonly proctoringPolicy: ProctoringPolicy | null;
  /** Null: no custom rules (the proctoring policy is evaluated). */
  readonly violationRules: ViolationRules | null;
  /** Null: the template sets none, the built-in scoring applies. */
  readonly scoringConfig: ScoringConfig | null;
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
