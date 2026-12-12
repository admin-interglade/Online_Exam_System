import { type MaterialDifficulty, type MaterialType } from '@/types/study-materials';

/** Personalised improvement plan (oes-backend docs/improvement-plan-api.md). */

export const PLAN_STATUSES = ['ACTIVE', 'COMPLETED', 'SUPERSEDED', 'CANCELLED'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export type TopicPriority = 'HIGH' | 'MEDIUM';
export type TopicStatus = 'IN_PROGRESS' | 'ACHIEVED';
export type MaterialState = 'NOT_STARTED' | 'STARTED' | 'COMPLETED';
export type PracticeStatus = 'RECOMMENDED' | 'IN_PROGRESS' | 'COMPLETED';
export type ActivityType = 'OPENED' | 'STARTED' | 'PROGRESS' | 'COMPLETED';

export interface ExamRef {
  id: string;
  title: string;
}

export interface PlanTopic {
  topicId: string | null;
  sectionId: string | null;
  topicName: string;
  sectionName: string;
  previousScore: number;
  priority: TopicPriority;
  targetScore: number;
  currentScore: number | null;
  progressPercentage: number;
  status: TopicStatus;
  materialsCount: number;
  practiceTestsCount: number;
}

export interface MaterialProgress {
  state: MaterialState;
  viewed: boolean;
  completed: boolean;
  progressPercentage: number;
}

export interface PlanMaterial {
  materialId: string;
  title: string;
  type: MaterialType;
  topic: string | null;
  difficulty: MaterialDifficulty | null;
  priority: TopicPriority;
  reason: string;
  downloadAllowed: boolean;
  progress: MaterialProgress;
}

export interface PlanPracticeTest {
  practiceTestId: string;
  title: string;
  topic: string | null;
  difficulty: MaterialDifficulty;
  questionCount: number;
  durationMinutes: number;
  bestScore: number | null;
  attempts: number;
  recommended: boolean;
  status: PracticeStatus;
}

export interface PlanStrength {
  sectionName: string;
  scorePercentage: number;
}

export interface PlanProgressSummary {
  materialsViewed: number;
  materialsTotal: number;
  testsCompleted: number;
  testsTotal: number;
  overall: number;
}

export interface Reattempt {
  possible: boolean;
  nextExamId: string | null;
  nextExamStartsAt: string | null;
}

export interface ImprovementPlan {
  planId: string;
  version: number;
  status: PlanStatus;
  generatedAt: string;
  lastRefreshedAt: string | null;
  sourceExam: ExamRef;
  sourceAttemptId: string;
  overallScore: number;
  targetScore: number;
  headline: string;
  strengths: PlanStrength[];
  priorityTopics: PlanTopic[];
  recommendedMaterials: PlanMaterial[];
  practiceTests: PlanPracticeTest[];
  progress: PlanProgressSummary;
  reattempt: Reattempt;
  unmappedTopics: string[];
}

export const NOT_AVAILABLE_REASONS = [
  'QUALIFIED',
  'NO_RESULT',
  'NOT_PUBLISHED',
  'NOT_LEVEL_1',
] as const;
export type NotAvailableReason = (typeof NOT_AVAILABLE_REASONS)[number];

/** A student either has a plan or the server says why not (404 IMPROVEMENT_PLAN_NOT_AVAILABLE). */
export type PlanResult =
  | { kind: 'plan'; plan: ImprovementPlan }
  | { kind: 'unavailable'; reason: NotAvailableReason | null };

export interface PlanSummary {
  planId: string;
  version: number;
  status: PlanStatus;
  sourceAttemptId: string;
  sourceExam: ExamRef;
  generatedAt: string;
  overallScore: number;
  overallProgress: number;
}

export interface PracticeProgress {
  testsCompleted: number;
  latestScore: number | null;
  bestScore: number | null;
  averageScore: number | null;
  improvement: number | null;
}

export interface MaterialsProgress {
  viewed: number;
  completed: number;
  totalRecommended: number;
}

export interface OverallProgress {
  materials: number;
  practice: number;
  topicImprovement: number;
  overall: number;
}

export interface PlanProgress {
  practice: PracticeProgress;
  materials: MaterialsProgress;
  overall: OverallProgress;
}

export interface ProgressHistoryPoint {
  date: string;
  topic: string;
  topicId: string | null;
  score: number;
  practiceTestId: string;
}

export interface RefreshResult {
  /** False when nothing new had happened since the last refresh (a no-op). */
  refreshed: boolean;
  plan: ImprovementPlan;
}

export interface PracticeStart {
  attemptId: string;
  practiceTestId: string;
  questionCount: number;
  durationMinutes: number;
  resumed: boolean;
  startedAt: string;
}

export interface ActivityInput {
  materialId: string;
  activityType: ActivityType;
  progressPercentage?: number;
}
