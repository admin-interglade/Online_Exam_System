/**
 * Pure rules of the student's result view (docs/student-result-api.md): the anonymous section
 * comparison and the qualification block with its next steps. No database, no clock.
 */

/** Two decimals, as stored scores are: 10.5, 8, -8.25. */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export interface SectionFacts {
  readonly position: number;
  readonly name: string;
  readonly maxMarks: number;
  readonly marksObtained: number;
  readonly percentage: number;
  readonly correct: number;
  readonly incorrect: number;
  readonly unanswered: number;
}

export interface SectionStatistic {
  readonly position: number;
  readonly averageScore: number;
  readonly topScore: number;
}

export interface SectionView {
  readonly sectionId: string;
  readonly name: string;
  readonly maxMarks: number;
  readonly marksObtained: number;
  readonly percentage: number;
  readonly correctCount: number;
  readonly incorrectCount: number;
  readonly unansweredCount: number;
  /** Aggregates of the exam's ranking population; null until a ranking has run. */
  readonly averageScore: number | null;
  readonly topperScore: number | null;
  readonly differenceFromAverage: number | null;
  readonly differenceFromTopper: number | null;
}

/**
 * The student's sections with the population's average and top score. Only aggregates are ever
 * attached: the comparison never names or identifies another student.
 */
export function sectionViews(
  sections: readonly SectionFacts[],
  statistics: readonly SectionStatistic[],
): SectionView[] {
  const byPosition = new Map(statistics.map((item) => [item.position, item]));
  return sections.map((section) => {
    const stats = byPosition.get(section.position);
    return {
      sectionId: `section-${String(section.position)}`,
      name: section.name,
      maxMarks: section.maxMarks,
      marksObtained: section.marksObtained,
      percentage: section.percentage,
      correctCount: section.correct,
      incorrectCount: section.incorrect,
      unansweredCount: section.unanswered,
      averageScore: stats ? stats.averageScore : null,
      topperScore: stats ? stats.topScore : null,
      differenceFromAverage: stats ? round2(section.marksObtained - stats.averageScore) : null,
      differenceFromTopper: stats ? round2(section.marksObtained - stats.topScore) : null,
    };
  });
}

/** What the student sees; `PENDING_RANKING` (stored) reads as PENDING. */
export type StudentQualificationStatus = 'QUALIFIED' | 'NOT_QUALIFIED' | 'PENDING' | 'NOT_ELIGIBLE';

/**
 * The next level's invitation as the level-eligibility module answers it, reduced to what the
 * result needs. `null`: not asked (no next level, or not qualified).
 */
export type NextLevelInvitation =
  | { readonly kind: 'ELIGIBLE' }
  | { readonly kind: 'NOT_ELIGIBLE'; readonly reason: string; readonly message: string }
  | null;

export interface QualificationInput {
  readonly stored: 'PENDING_RANKING' | 'QUALIFIED' | 'NOT_QUALIFIED';
  /** The next level's code (LEVEL_2) and name; only when the stored decision is QUALIFIED. */
  readonly nextLevel: { readonly code: string; readonly name: string } | null;
  readonly invitation: NextLevelInvitation;
  /** NOT_QUALIFIED only: whether this exam still allows another attempt (the flow re-checks). */
  readonly reattemptAvailable: boolean;
}

export interface QualificationView {
  readonly status: StudentQualificationStatus;
  readonly nextLevel: string | null;
  readonly nextLevelName: string | null;
  /** True: an exam of the next level is open to the student; null: not applicable or unknown. */
  readonly nextExamAvailable: boolean | null;
  readonly message: string;
  readonly nextSteps: readonly string[];
  /** The actions the page may offer; the frontend never decides these itself. */
  readonly actions: {
    readonly viewNextLevel: boolean;
    readonly improvementPlan: boolean;
    readonly registerReattempt: boolean;
  };
}

const NO_ACTIONS = { viewNextLevel: false, improvementPlan: false, registerReattempt: false };

/** Eligibility rows that were withdrawn or ran out: qualified once, but cannot go on now. */
const NOT_ELIGIBLE_REASONS = new Set(['ELIGIBILITY_EXPIRED', 'ELIGIBILITY_REVOKED']);

/**
 * The qualification block. The decision itself is the finalized evaluation's (stored); this only
 * adds whether the next level is open and the wording of the next steps.
 */
export function qualificationView(input: QualificationInput): QualificationView {
  if (input.stored === 'PENDING_RANKING') {
    return {
      status: 'PENDING',
      nextLevel: null,
      nextLevelName: null,
      nextExamAvailable: null,
      message: 'Your qualification for the next level will be decided once the rankings are final.',
      nextSteps: ['Check this page again after the rankings are announced.'],
      actions: NO_ACTIONS,
    };
  }

  if (input.stored === 'NOT_QUALIFIED') {
    return {
      status: 'NOT_QUALIFIED',
      nextLevel: null,
      nextLevelName: null,
      nextExamAvailable: null,
      message:
        'Keep learning and building your confidence. You can review your performance and prepare for your next attempt.',
      nextSteps: [
        'Review your section-wise performance below.',
        'Practise the sections where you scored below the average.',
        ...(input.reattemptAvailable ? ['Register for a re-attempt when you feel ready.'] : []),
      ],
      actions: {
        viewNextLevel: false,
        improvementPlan: true,
        registerReattempt: input.reattemptAvailable,
      },
    };
  }

  // QUALIFIED
  const level = input.nextLevel;
  if (level === null) {
    return {
      status: 'QUALIFIED',
      nextLevel: null,
      nextLevelName: null,
      nextExamAvailable: null,
      message: 'Congratulations! You have qualified.',
      nextSteps: [],
      actions: NO_ACTIONS,
    };
  }
  const invitation = input.invitation;
  if (invitation?.kind === 'NOT_ELIGIBLE' && NOT_ELIGIBLE_REASONS.has(invitation.reason)) {
    return {
      status: 'NOT_ELIGIBLE',
      nextLevel: level.code,
      nextLevelName: level.name,
      nextExamAvailable: false,
      message: invitation.message,
      nextSteps: ['Contact the organizer if you think this is a mistake.'],
      actions: NO_ACTIONS,
    };
  }
  const available = invitation === null ? null : invitation.kind === 'ELIGIBLE';
  return {
    status: 'QUALIFIED',
    nextLevel: level.code,
    nextLevelName: level.name,
    nextExamAvailable: available,
    message: `Congratulations! You have qualified for ${level.name}.`,
    nextSteps:
      available === true
        ? [
            `Review the ${level.name} exam details.`,
            'Check the exam schedule.',
            'Complete registration if required.',
          ]
        : [
            `The ${level.name} exam is not scheduled yet: you will be notified when it is.`,
            'Keep practising in the meantime.',
          ],
    actions: { viewNextLevel: true, improvementPlan: false, registerReattempt: false },
  };
}

/** Whether a NOT_QUALIFIED student may try this exam again (the re-attempt flow checks fully). */
export function reattemptLeft(input: {
  levelSequence: number;
  finishedAttempts: number;
  maxAttempts: number;
  examStatus: string;
  examEndsAt: Date | null;
  now: Date;
}): boolean {
  if (input.levelSequence !== 1) return false;
  if (input.finishedAttempts >= input.maxAttempts) return false;
  if (input.examStatus !== 'PUBLISHED') return false;
  return input.examEndsAt === null || input.examEndsAt.getTime() > input.now.getTime();
}

/** The student's published result (docs/student-result-api.md): only their own values. */
export interface StudentResultView {
  readonly attemptId: string;
  readonly exam: {
    readonly examId: string;
    readonly name: string;
    /** Level code, e.g. LEVEL_1. */
    readonly level: string;
    readonly levelName: string;
    /** There is no exam-cycle record yet: always null until one exists. */
    readonly examCycle: string | null;
  };
  readonly student: {
    readonly name: string;
    /** No roll or registration number exists yet: always null until one does. */
    readonly rollNumber: string | null;
  };
  readonly result: {
    readonly totalMarks: number;
    readonly marksObtained: number;
    readonly percentage: number;
    readonly percentile: number | null;
    readonly overallRank: number | null;
    readonly categoryRank: number | null;
    readonly schoolRank: number | null;
    /** Size of each ranked group (the "of N"). */
    readonly totals: {
      readonly overall: number | null;
      readonly category: number | null;
      readonly school: number | null;
    };
    readonly outcome: 'PASS' | 'FAIL';
    /** Same as `qualification.status`. */
    readonly status: StudentQualificationStatus;
    readonly publishedAt: string | null;
    readonly evaluationVersion: number;
  };
  readonly sections: readonly SectionView[];
  readonly qualification: QualificationView;
  readonly download: { readonly available: boolean };
}
