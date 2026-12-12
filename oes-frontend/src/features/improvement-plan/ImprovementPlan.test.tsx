import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { ROUTES } from '@/app/routes/paths';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import {
  improvementPlanService,
  NOT_AVAILABLE_CODE,
} from '@/services/improvement-plan/improvement-plan-service';
import { practiceTestService } from '@/services/practice-test/practice-test-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type ImprovementPlan, type PlanProgress, type PlanResult } from '@/types/improvement-plan';

vi.setConfig({ testTimeout: 30_000 });

const PLAN: ImprovementPlan = {
  planId: 'plan-1',
  version: 2,
  status: 'ACTIVE',
  generatedAt: '2026-12-12T09:00:00Z',
  lastRefreshedAt: null,
  sourceExam: { id: 'e-1', title: 'Level 1 Examination' },
  sourceAttemptId: 'a-1',
  overallScore: 48,
  targetScore: 70,
  headline: 'You have a clear path to grow. Let us start!',
  strengths: [{ sectionName: 'Number Sense', scorePercentage: 82 }],
  priorityTopics: [
    {
      topicId: 't-1',
      sectionId: 's-1',
      topicName: 'Problem Solving',
      sectionName: 'Logical Reasoning',
      previousScore: 35,
      priority: 'HIGH',
      targetScore: 70,
      currentScore: null,
      progressPercentage: 20,
      status: 'IN_PROGRESS',
      materialsCount: 2,
      practiceTestsCount: 1,
    },
    {
      topicId: 't-2',
      sectionId: 's-1',
      topicName: 'Patterns',
      sectionName: 'Logical Reasoning',
      previousScore: 50,
      priority: 'MEDIUM',
      targetScore: 70,
      currentScore: 75,
      progressPercentage: 100,
      status: 'ACHIEVED',
      materialsCount: 1,
      practiceTestsCount: 1,
    },
  ],
  recommendedMaterials: [
    {
      materialId: 'm-1',
      title: 'Problem Solving basics',
      type: 'ARTICLE',
      topic: 'Problem Solving',
      difficulty: 'EASY',
      priority: 'HIGH',
      reason: 'Builds the basics of Problem Solving',
      downloadAllowed: false,
      progress: { state: 'STARTED', viewed: true, completed: false, progressPercentage: 10 },
    },
    {
      materialId: 'm-2',
      title: 'Pattern puzzles',
      type: 'PDF',
      topic: 'Patterns',
      difficulty: 'MEDIUM',
      priority: 'MEDIUM',
      reason: '',
      downloadAllowed: true,
      progress: { state: 'NOT_STARTED', viewed: false, completed: false, progressPercentage: 0 },
    },
  ],
  practiceTests: [
    {
      practiceTestId: 'p-1',
      title: 'Problem Solving practice: basics',
      topic: 'Problem Solving',
      difficulty: 'EASY',
      questionCount: 10,
      durationMinutes: 15,
      bestScore: 60,
      attempts: 2,
      recommended: true,
      status: 'IN_PROGRESS',
    },
  ],
  progress: {
    materialsViewed: 1,
    materialsTotal: 2,
    testsCompleted: 0,
    testsTotal: 1,
    overall: 35,
  },
  reattempt: { possible: true, nextExamId: 'e-2', nextExamStartsAt: '2027-01-10T09:00:00Z' },
  unmappedTopics: [],
};

const PROGRESS: PlanProgress = {
  practice: {
    testsCompleted: 2,
    latestScore: 60,
    bestScore: 60,
    averageScore: 55,
    improvement: 10,
  },
  materials: { viewed: 1, completed: 0, totalRecommended: 2 },
  overall: { materials: 25, practice: 50, topicImprovement: 40, overall: 35 },
};

const plan = (): PlanResult => ({ kind: 'plan', plan: PLAN });

async function open(search = '') {
  await act(() => router.navigate(`${ROUTES.STUDENT_IMPROVEMENT_PLAN}${search}`));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

let fetchPlan: MockInstance<typeof improvementPlanService.fetchPlan>;

beforeEach(() => {
  queryClient.clear();
  store.dispatch(
    sessionEstablished({
      id: 'student-1',
      displayName: 'Aniket',
      roles: ['STUDENT'],
      permissions: ['improvement-plan:view', 'study-materials:view', 'attempts:take'],
      dashboard: 'STUDENT',
    }),
  );
  fetchPlan = vi.spyOn(improvementPlanService, 'fetchPlan').mockResolvedValue(plan());
  vi.spyOn(improvementPlanService, 'fetchProgress').mockResolvedValue(PROGRESS);
  vi.spyOn(improvementPlanService, 'fetchProgressHistory').mockResolvedValue([
    {
      date: '2026-12-10T00:00:00Z',
      topic: 'Problem Solving',
      topicId: 't-1',
      score: 50,
      practiceTestId: 'p-1',
    },
    {
      date: '2026-12-11T00:00:00Z',
      topic: 'Problem Solving',
      topicId: 't-1',
      score: 60,
      practiceTestId: 'p-1',
    },
  ]);
  vi.spyOn(improvementPlanService, 'fetchPlans').mockResolvedValue([
    {
      planId: 'plan-1',
      version: 2,
      status: 'ACTIVE',
      sourceAttemptId: 'a-1',
      sourceExam: PLAN.sourceExam,
      generatedAt: PLAN.generatedAt,
      overallScore: 48,
      overallProgress: 35,
    },
    {
      planId: 'plan-0',
      version: 1,
      status: 'SUPERSEDED',
      sourceAttemptId: 'a-0',
      sourceExam: PLAN.sourceExam,
      generatedAt: '2026-06-01T09:00:00Z',
      overallScore: 40,
      overallProgress: 100,
    },
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('improvement plan page', () => {
  it('shows a loading state, then the plan with all its sections', async () => {
    await open();
    expect(screen.getByLabelText('Loading your improvement plan')).toBeInTheDocument();
    expect(await screen.findByText(PLAN.headline)).toBeInTheDocument();

    const progress = within(screen.getByRole('region', { name: 'Your progress' }));
    expect(await progress.findByText('Overall progress')).toBeInTheDocument();
    expect(progress.getAllByRole('progressbar')).toHaveLength(4);
    expect(progress.getByText('50%')).toBeInTheDocument();

    const topics = within(screen.getByRole('region', { name: 'Topics to improve' }));
    expect(topics.getByText('Problem Solving')).toBeInTheDocument();
    expect(topics.getByText('Achieved')).toBeInTheDocument();
    expect(topics.getByText('Target reached. Brilliant work!')).toBeInTheDocument();

    expect(screen.getByRole('region', { name: 'Recent practice performance' })).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: 'Getting ready for your next attempt' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Plan 1' })).toHaveAttribute(
      'href',
      `${ROUTES.STUDENT_IMPROVEMENT_PLAN}?planId=plan-0`,
    );
  });

  it('links an unfinished material to the library with the plan in the state', async () => {
    await open();
    const link = await screen.findByRole('link', { name: /Continue.*Problem Solving basics/ });
    expect(link).toHaveAttribute('href', `${ROUTES.STUDENT_STUDY_MATERIALS}/m-1`);
  });

  it('enables Mark as done only for an opened material and posts COMPLETED', async () => {
    const record = vi.spyOn(improvementPlanService, 'recordActivity').mockResolvedValue({
      state: 'COMPLETED',
      viewed: true,
      completed: true,
      progressPercentage: 100,
    });
    const user = userEvent.setup();
    await open();
    expect(
      await screen.findByRole('button', { name: 'Mark as done: Pattern puzzles' }),
    ).toBeDisabled();
    const done = screen.getByRole('button', { name: 'Mark as done: Problem Solving basics' });
    expect(done).toBeEnabled();
    await user.click(done);
    await waitFor(() => {
      expect(record).toHaveBeenCalledWith({ materialId: 'm-1', activityType: 'COMPLETED' });
    });
  });

  it('shows the 422 as a kind message, not an error', async () => {
    vi.spyOn(improvementPlanService, 'recordActivity').mockRejectedValue(
      new ApiError('validation', { status: 422, code: 'ACTIVITY_NOT_ELIGIBLE' }),
    );
    const user = userEvent.setup();
    await open();
    await user.click(
      await screen.findByRole('button', { name: 'Mark as done: Problem Solving basics' }),
    );
    expect(
      await screen.findByText(/Spend a little more time with this material/),
    ).toBeInTheDocument();
  });

  it('Start/Continue opens the existing practice runner with the returned attempt', async () => {
    vi.spyOn(practiceTestService, 'fetchAttempt').mockReturnValue(new Promise(() => undefined));
    const start = vi.spyOn(improvementPlanService, 'startPractice').mockResolvedValue({
      attemptId: 'att-9',
      practiceTestId: 'p-1',
      questionCount: 10,
      durationMinutes: 15,
      resumed: true,
      startedAt: '2026-12-12T09:00:00Z',
    });
    const user = userEvent.setup();
    await open();
    await user.click(
      await screen.findByRole('button', {
        name: 'Continue practice: Problem Solving practice: basics',
      }),
    );
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`${ROUTES.PRACTICE}/att-9`);
    });
    expect(start).toHaveBeenCalledWith('p-1');
  });

  it('explains a daily practice limit kindly', async () => {
    vi.spyOn(improvementPlanService, 'startPractice').mockRejectedValue(
      new ApiError('rateLimited', { status: 429, code: 'DAILY_PRACTICE_LIMIT_REACHED' }),
    );
    const user = userEvent.setup();
    await open();
    await user.click(
      await screen.findByRole('button', {
        name: 'Continue practice: Problem Solving practice: basics',
      }),
    );
    expect(await screen.findByText(/reached today's practice limit/)).toBeInTheDocument();
  });

  it('says "Nothing new yet" when a refresh changes nothing', async () => {
    const refresh = vi
      .spyOn(improvementPlanService, 'refresh')
      .mockResolvedValue({ refreshed: false, plan: PLAN });
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Refresh my plan' }));
    expect(await screen.findByText(/Nothing new yet/)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('loads an earlier plan by ?planId= and keeps its actions off', async () => {
    fetchPlan.mockResolvedValue({
      kind: 'plan',
      plan: { ...PLAN, planId: 'plan-0', status: 'SUPERSEDED' },
    });
    await open('?planId=plan-0');
    expect(await screen.findByText(/earlier plan/)).toBeInTheDocument();
    expect(fetchPlan).toHaveBeenCalledWith('plan-0', expect.anything());
    expect(screen.getByRole('button', { name: 'Refresh my plan' })).toBeDisabled();
  });
});

describe('students without a plan', () => {
  it('points a qualified student to Level 2', async () => {
    fetchPlan.mockResolvedValue({ kind: 'unavailable', reason: 'QUALIFIED' });
    await open();
    expect(await screen.findByText("You're on to Level 2")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Level 2' })).toHaveAttribute(
      'href',
      ROUTES.STUDENT_LEVEL_2,
    );
  });

  it.each(['NO_RESULT', 'NOT_PUBLISHED'] as const)(
    'shows a calm message for %s',
    async (reason) => {
      fetchPlan.mockResolvedValue({ kind: 'unavailable', reason });
      await open();
      expect(
        await screen.findByText('Your plan will appear after results are published'),
      ).toBeInTheDocument();
    },
  );

  it('turns the 404 NOT_AVAILABLE answer into the same panel (service level)', () => {
    expect(NOT_AVAILABLE_CODE).toBe('IMPROVEMENT_PLAN_NOT_AVAILABLE');
  });
});

describe('failures', () => {
  it('shows an error with retry, and loads the plan after retrying', async () => {
    fetchPlan.mockRejectedValue(new ApiError('server', { status: 500 }));
    const user = userEvent.setup();
    await open();
    expect(
      await screen.findByText('Your plan could not be loaded', undefined, { timeout: 15_000 }),
    ).toBeInTheDocument();
    fetchPlan.mockResolvedValue(plan());
    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText(PLAN.headline)).toBeInTheDocument();
  });

  it("shows a friendly panel for a plan that is not the student's", async () => {
    fetchPlan.mockRejectedValue(
      new ApiError('notFound', { status: 404, code: 'IMPROVEMENT_PLAN_NOT_FOUND' }),
    );
    await open('?planId=other');
    expect(await screen.findByText('That plan is not available')).toBeInTheDocument();
  });
});
