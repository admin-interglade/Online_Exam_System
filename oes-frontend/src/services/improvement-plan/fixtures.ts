/** Raw API payloads (docs/improvement-plan-api.md) shared by the parser and service tests. */
export const RAW_TOPIC = {
  topicId: 't-1',
  sectionId: 's-1',
  topicName: 'Problem Solving',
  sectionName: 'Logical Reasoning',
  previousScore: 35.5,
  priority: 'HIGH',
  targetScore: 70,
  currentScore: null,
  progressPercentage: 20,
  status: 'IN_PROGRESS',
  materialsCount: 2,
  practiceTestsCount: 1,
};

export const RAW_MATERIAL = {
  materialId: 'm-1',
  title: 'Builds the basics',
  type: 'ARTICLE',
  topic: 'Problem Solving',
  difficulty: 'EASY',
  priority: 'HIGH',
  reason: 'Builds the basics of Problem Solving',
  downloadAllowed: false,
  progress: { state: 'NOT_STARTED', viewed: false, completed: false, progressPercentage: 0 },
};

export const RAW_PRACTICE = {
  practiceTestId: 'p-1',
  title: 'Problem Solving practice: basics',
  topic: 'Problem Solving',
  difficulty: 'EASY',
  questionCount: 10,
  durationMinutes: 15,
  bestScore: null,
  attempts: 0,
  recommended: true,
  status: 'RECOMMENDED',
};

export const RAW_PLAN = {
  planId: 'plan-1',
  version: 1,
  status: 'ACTIVE',
  generatedAt: '2026-12-12T09:00:00Z',
  lastRefreshedAt: null,
  sourceExam: { id: 'e-1', title: 'Level 1 Examination' },
  sourceAttemptId: 'a-1',
  overallScore: 48.25,
  targetScore: 70,
  headline: 'You have a clear path to grow. Let us start!',
  strengths: [{ sectionName: 'Number Sense', scorePercentage: 82 }],
  priorityTopics: [RAW_TOPIC],
  recommendedMaterials: [RAW_MATERIAL],
  practiceTests: [RAW_PRACTICE],
  progress: { materialsViewed: 0, materialsTotal: 1, testsCompleted: 0, testsTotal: 1, overall: 0 },
  reattempt: { possible: true, nextExamId: 'e-2', nextExamStartsAt: '2027-01-10T09:00:00Z' },
  unmappedTopics: [],
};
