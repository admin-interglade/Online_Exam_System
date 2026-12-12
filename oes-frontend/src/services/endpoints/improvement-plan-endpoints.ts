/**
 * Personalised improvement plan (CONFIRMED: oes-backend docs/improvement-plan-api.md). Paths are
 * relative to VITE_API_BASE_URL (`…/api/v1`). The student is the session: no student id is sent.
 */
const plan = '/student/improvement-plan';

export const IMPROVEMENT_PLAN_ENDPOINTS = {
  /** GET ?planId: the plan view (default: the active plan). 404 IMPROVEMENT_PLAN_NOT_AVAILABLE has a `reason`. */
  plan,
  /** GET: history of the student's plans. */
  plans: `${plan}/plans`,
  /** POST { attemptId }: reads (or creates) the plan of the caller's own attempt. */
  generate: `${plan}/generate`,
  /** GET ?planId: TopicView[]. */
  topics: `${plan}/topics`,
  /** GET ?topicId&difficulty&page&pageSize&planId: MaterialRecommendation[]. */
  materials: `${plan}/materials`,
  /** POST { activityType, progressPercentage? }; ?planId. */
  materialActivity: (materialId: string) =>
    `${plan}/materials/${encodeURIComponent(materialId)}/activity`,
  /** GET ?planId: PracticeRecommendation[]. */
  practiceTests: `${plan}/practice-tests`,
  /** GET ?planId. */
  progress: `${plan}/progress`,
  /** GET ?topicId&planId: score trend points, ascending by date. */
  progressHistory: `${plan}/progress/history`,
  /** POST: re-reads practice progress and re-ranks; `refreshed: false` when nothing is new. */
  refresh: `${plan}/refresh`,
  /** POST: starts (or resumes) a plan practice test; continue in the practice runner. */
  startPractice: (practiceTestId: string) =>
    `/student/practice-tests/${encodeURIComponent(practiceTestId)}/start`,
} as const;
