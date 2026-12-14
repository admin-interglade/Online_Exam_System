/**
 * Proctoring review (oes-backend docs/proctoring-rules-api.md): attempts a rule flagged or
 * paused, and an attempt's integrity score with every rule evaluation.
 */

export const REVIEW_QUEUE_FILTERS = ['ALL', 'FLAGGED', 'PAUSED'] as const;
export type ReviewQueueFilter = (typeof REVIEW_QUEUE_FILTERS)[number];

export const RULE_ACTIONS = [
  'WARN',
  'FINAL_WARNING',
  'FLAG_FOR_REVIEW',
  'PAUSE',
  'AUTO_SUBMIT',
] as const;
export type RuleAction = (typeof RULE_ACTIONS)[number];

export interface ReviewPause {
  since: string;
  reason: string | null;
}

export interface ReviewQueueItem {
  attemptId: string;
  examId: string;
  examTitle: string;
  studentId: string;
  studentName: string;
  status: string;
  startedAt: string;
  integrityScore: number;
  reviewStatus: 'NONE' | 'FLAGGED';
  flaggedAt: string | null;
  paused: ReviewPause | null;
  appliedActions: number;
}

export interface ReviewQueuePage {
  items: ReviewQueueItem[];
  page: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

export interface RuleEvaluation {
  id: string;
  thresholdId: string;
  metric: string;
  eventType: string | null;
  thresholdValue: number;
  observedValue: number;
  action: RuleAction;
  outcome: 'APPLIED' | 'SKIPPED';
  outcomeReason: string | null;
  message: string | null;
  scoreAfter: number;
  evaluatedAt: string;
}

export interface AttemptIntegrity {
  attemptId: string;
  examTitle: string;
  studentName: string;
  status: string;
  integrityScore: number;
  initialScore: number;
  reviewStatus: 'NONE' | 'FLAGGED';
  flaggedAt: string | null;
  paused: ReviewPause | null;
  pauseCount: number;
  rulesSource: 'TEMPLATE_RULES' | 'PROCTORING_POLICY';
  violationCount: number;
  eventCounts: { eventType: string; count: number; weight: number; countsAsViolation: boolean }[];
  evaluations: RuleEvaluation[];
}

export interface ResumePausedResult {
  attemptId: string;
  resumedAt: string;
  expiresAt: string;
  pausedSeconds: number;
}
