import { type RuleSource } from '@/types/reattempt';

/** Admin copy for the Level 1 re-attempt rules page. */
export const RULES_CONTENT = {
  pageTitle: 'Re-attempt rules',
  navLabel: 'Re-attempt rules',
  intro:
    'Decide how many attempts a Level 1 student gets, when they can try again and how questions are chosen. Every save creates a new version; earlier versions stay in the history.',
  loadError: {
    title: "We couldn't load the rules",
    message: 'Check your connection and try again.',
  },
  readOnly: 'You can view these rules but not change them.',

  scope: {
    legend: 'Applies to',
    all: 'All Level 1 exams (default)',
    one: 'One exam',
    examId: 'Exam ID',
    examHelp: 'The ID of a Level 1 exam. A rule for one exam replaces the default for that exam.',
    show: 'Show rules',
    examRequired: 'Enter the exam ID.',
  },
  active: {
    title: 'Active rules',
    version: (version: number | null) =>
      version === null ? 'Built-in defaults' : `Version ${String(version)}`,
    since: 'Active since',
    updatedBy: 'Updated by',
    sources: {
      DEFAULT: 'Built-in default',
      LEVEL: 'Level 1 default',
      EXAM: 'This exam only',
    } satisfies Record<RuleSource, string>,
    inheritsLevel: 'This exam uses the Level 1 default. Saving creates a rule for this exam only.',
    inheritsBuiltIn: 'No rule has been saved yet, so the built-in defaults apply.',
  },

  fields: {
    maxAttempts: 'Maximum attempts',
    maxAttemptsHelp: 'Counts finished attempts and open re-attempt registrations (1 to 20).',
    coolingPeriodDays: 'Cooling period (days)',
    coolingPeriodHelp: 'Days after the last attempt before the student can register again.',
    minimumGapDays: 'Minimum gap (days)',
    minimumGapHelp: 'The next exam must start at least this many days after the last attempt.',
    cycleMode: 'Next eligible cycle',
    cycleModes: {
      NEXT_CYCLE: 'Only the first upcoming eligible exam',
      ANY_UPCOMING_CYCLE: 'Any upcoming eligible exam',
    },
    fee: 'Re-attempt fee',
    free: 'Free re-attempts',
    freeHelp: 'When on, the fee is 0 and cannot be edited.',
    reusePolicy: 'Question reuse',
    reusePolicies: {
      EXCLUDE_PREVIOUSLY_SEEN: 'Exclude questions the student has already seen',
      ALLOW_REUSE: 'Allow questions to repeat',
    },
    fallback: 'If there are not enough new questions',
    fallbacks: {
      STRICT_EXCLUSION: 'Stop: do not start the attempt',
      ALLOW_LIMITED_REUSE: 'Allow a limited number of repeated questions',
    },
    limit: 'Most questions that may repeat',
    limitHelp: 'Counted for the whole attempt. The least recently seen questions are used first.',
    auto: 'Eligible automatically after a non-qualifying result',
    autoHelp: 'When off, an administrator must approve each student first.',
  },

  settings: 'Rule settings',
  save: 'Review and save',
  saving: 'Saving',
  confirm: {
    title: 'Save these rules?',
    description: (scope: string, next: number | null) =>
      `This creates ${next === null ? 'the first saved version' : `version ${String(next)}`} for ${scope}. It applies to new registrations from now on; attempts already registered keep the rules they were created under.`,
    label: 'Save rules',
    cancel: 'Keep editing',
    scopeAll: 'all Level 1 exams',
    scopeExam: (examId: string) => `exam ${examId}`,
  },
  saved: (version: number | null) =>
    version === null
      ? 'Re-attempt rules saved.'
      : `Re-attempt rules saved as version ${String(version)}.`,
  noChanges: 'No changes to save: these settings are already active.',

  history: {
    title: 'Version history',
    caption: 'Re-attempt rule versions',
    empty: 'No earlier versions yet.',
    error: 'The version history could not be loaded.',
    columns: {
      version: 'Version',
      scope: 'Applies to',
      attempts: 'Max attempts',
      cooling: 'Cooling (days)',
      gap: 'Gap (days)',
      fee: 'Fee',
      reuse: 'Question reuse',
      since: 'Effective from',
      by: 'Updated by',
    },
    free: 'Free',
    notAvailable: '-',
  },
} as const;
