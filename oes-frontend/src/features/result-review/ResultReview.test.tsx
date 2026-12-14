import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { examSchedulingService } from '@/services/exam-scheduling/exam-scheduling-service';
import { resultReviewService } from '@/services/result-review/result-review-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import {
  type AttemptReview,
  type Publication,
  type PublicationReadiness,
  type PublicationStatusView,
  type ReviewItem,
  type ReviewSummary,
} from '@/types/result-review';

import { RESULT_REVIEW_PATHS } from './paths';
import {
  DEFAULT_QUERY,
  queryFromSearch,
  reasonProblem,
  scheduleInstant,
  searchFromQuery,
} from './review-model';

vi.setConfig({ testTimeout: 30_000 });

const EXAM = '6f1c2d3e-0000-4000-8000-000000000001';
const ATTEMPT = '6f1c2d3e-0000-4000-8000-000000000002';
const CATEGORY = '6f1c2d3e-0000-4000-8000-000000000003';

const SUMMARY: ReviewSummary = {
  examId: EXAM,
  examTitle: 'Olympiad Level 1',
  examLevel: 'LEVEL_1',
  levelName: 'Level 1',
  examCycle: '2026-27',
  totalAttempts: 3,
  evaluatedAttempts: 3,
  pendingEvaluation: 0,
  eligibleResults: 2,
  publishedResults: 0,
  flaggedAttempts: 1,
  pendingReview: 1,
  withheldAttempts: 0,
  disqualifiedAttempts: 0,
  statistics: {
    passCount: 2,
    failCount: 0,
    passPercentage: 100,
    averageScore: 71.25,
    highestScore: 80,
    lowestScore: 62.5,
  },
  scoreDistribution: [
    { range: '0-20%', count: 0 },
    { range: '61-80%', count: 2 },
  ],
  stage: 'IN_REVIEW',
  latestPublication: null,
};

const ITEM: ReviewItem = {
  attemptId: ATTEMPT,
  resultId: '6f1c2d3e-0000-4000-8000-000000000004',
  studentId: '6f1c2d3e-0000-4000-8000-000000000005',
  studentName: 'Asha Rao',
  schoolId: null,
  schoolName: 'Green Valley School',
  categoryId: CATEGORY,
  category: 'Junior',
  score: 62.5,
  maximumMarks: 100,
  percentage: 62.5,
  result: 'PASS',
  qualificationStatus: 'QUALIFIED',
  reviewStatus: 'PENDING_REVIEW',
  proctoringFlags: 3,
  highestSeverity: 'CRITICAL',
  needsReview: true,
  submittedAt: '2026-12-01T10:00:00Z',
};

const REVIEW: AttemptReview = {
  attemptId: ATTEMPT,
  resultId: ITEM.resultId,
  exam: { examId: EXAM, title: 'Olympiad Level 1', level: 'LEVEL_1', levelName: 'Level 1' },
  student: {
    studentId: ITEM.studentId,
    name: 'Asha Rao',
    email: 'asha@example.test',
    schoolName: 'Green Valley School',
    category: 'Junior',
  },
  attempt: {
    attemptNumber: 1,
    status: 'SUBMITTED',
    startedAt: '2026-12-01T09:00:00Z',
    submittedAt: '2026-12-01T10:00:00Z',
    submissionType: 'MANUAL',
  },
  result: {
    score: 62.5,
    maximumMarks: 100,
    percentage: 62.5,
    result: 'PASS',
    qualificationStatus: 'QUALIFIED',
    nextLevel: 'LEVEL_2',
    evaluationVersion: 1,
    evaluatedAt: '2026-12-01T10:05:00Z',
    resultStatus: 'PROVISIONAL',
    publishedAt: null,
    sections: [],
  },
  evaluationStatus: 'COMPLETED',
  reviewStatus: 'PENDING_REVIEW',
  allowedDecisions: ['APPROVE', 'WITHHOLD', 'DISQUALIFY'],
  proctoring: {
    flagCount: 3,
    needsReview: true,
    flaggedByRules: false,
    flaggedAt: null,
    integrityScore: 70,
    highestSeverity: 'CRITICAL',
    countsByType: [{ type: 'MULTIPLE_FACES', count: 3 }],
    flags: [
      {
        eventId: '6f1c2d3e-0000-4000-8000-000000000006',
        type: 'MULTIPLE_FACES',
        severity: 'CRITICAL',
        occurredAt: '2026-12-01T09:30:00Z',
      },
    ],
    flagsTruncated: false,
    evidenceAvailable: false,
  },
  history: [],
};

const READY: PublicationReadiness = {
  examId: EXAM,
  scope: 'ALL',
  categoryIds: [],
  ready: true,
  blockers: [],
  counts: {
    total: 3,
    pendingEvaluation: 0,
    pendingReview: 0,
    toPublish: 2,
    alreadyPublished: 0,
    withheld: 1,
    disqualified: 0,
  },
  scheduled: null,
};

const PUBLICATION: Publication = {
  publicationId: '6f1c2d3e-0000-4000-8000-000000000007',
  examId: EXAM,
  status: 'PUBLISHED',
  scope: 'ALL',
  categoryIds: [],
  scheduledAt: null,
  publishedAt: '2026-12-10T10:00:00Z',
  publicationVersion: 1,
  eligibleCount: 2,
  publishedCount: 2,
  withheldCount: 1,
  disqualifiedCount: 0,
  failure: null,
  leaderboard: { status: 'PUBLISHED', rankingVersion: 1, message: null },
  notifications: { sent: 0, pending: 2 },
  alreadyPublished: false,
};

const NOT_PUBLISHED: PublicationStatusView = {
  examId: EXAM,
  current: {
    ...PUBLICATION,
    publicationId: null,
    status: 'NOT_PUBLISHED',
    scope: null,
    publishedAt: null,
    publicationVersion: null,
    publishedCount: 0,
    leaderboard: { status: 'PENDING', rankingVersion: null, message: null },
    notifications: { sent: 0, pending: 0 },
  },
  scheduled: null,
  history: [],
  totals: { eligibleCount: 2, publishedCount: 0, withheldCount: 1, disqualifiedCount: 0 },
};

type Service = typeof resultReviewService;
let summarySpy: MockInstance<Service['summary']>;
let listSpy: MockInstance<Service['list']>;
let readinessSpy: MockInstance<Service['readiness']>;
let statusSpy: MockInstance<Service['publicationStatus']>;

function signIn(permissions: string[] = ['results:read', 'results:publish']) {
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'Org Admin',
      roles: ['ORGANIZATION_ADMIN'],
      permissions,
      dashboard: 'ORGANIZATION_ADMIN',
    }),
  );
}

async function open(url: string) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

beforeEach(() => {
  queryClient.clear();
  signIn();
  summarySpy = vi.spyOn(resultReviewService, 'summary').mockResolvedValue(SUMMARY);
  listSpy = vi.spyOn(resultReviewService, 'list').mockResolvedValue({
    items: [ITEM],
    pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
  });
  vi.spyOn(resultReviewService, 'options').mockResolvedValue({
    categories: [{ id: CATEGORY, name: 'Junior', count: 3 }],
    schools: [],
  });
  vi.spyOn(resultReviewService, 'attempt').mockResolvedValue(REVIEW);
  readinessSpy = vi.spyOn(resultReviewService, 'readiness').mockResolvedValue(READY);
  statusSpy = vi.spyOn(resultReviewService, 'publicationStatus').mockResolvedValue(NOT_PUBLISHED);
  vi.spyOn(examSchedulingService, 'fetchOptions').mockResolvedValue({
    categories: [],
    levels: [],
    allocationModes: [],
    phases: [],
    timeZone: 'Asia/Kolkata',
    limits: { maxSlotCapacity: 500, maxAssignBatch: 500, maxReasonLength: 500 },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('result review dashboard', () => {
  it('shows the server statistics, the review warning and the attempts', async () => {
    await open(RESULT_REVIEW_PATHS.review(EXAM));
    expect(await screen.findByRole('heading', { name: 'Result review' })).toBeInTheDocument();
    expect(screen.getByText('Review needed before publication')).toBeInTheDocument();
    expect(screen.getByText('In review')).toBeInTheDocument();
    expect(screen.getByText('71.25')).toBeInTheDocument();
    const row = await screen.findByRole('link', { name: 'Asha Rao' });
    expect(row).toHaveAttribute('href', RESULT_REVIEW_PATHS.attempt(ATTEMPT));
    expect(screen.getAllByText('Pending review').length).toBeGreaterThan(0);
  });

  it('sends the filters from the URL to the server', async () => {
    await open(RESULT_REVIEW_PATHS.review(EXAM, `status=PENDING_REVIEW&categoryId=${CATEGORY}`));
    await screen.findByRole('link', { name: 'Asha Rao' });
    expect(listSpy).toHaveBeenCalledWith(
      EXAM,
      expect.objectContaining({ status: 'PENDING_REVIEW', categoryId: CATEGORY, page: 1 }),
      expect.anything(),
    );
  });

  it('shows a permission message instead of the dashboard', async () => {
    summarySpy.mockRejectedValue(new ApiError('forbidden', { status: 403 }));
    await open(RESULT_REVIEW_PATHS.review(EXAM));
    expect(await screen.findByText('Not allowed')).toBeInTheDocument();
  });

  it('turns away users who cannot read results', async () => {
    signIn(['exams:read']);
    await open(RESULT_REVIEW_PATHS.review(EXAM));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/unauthorized');
    });
    expect(summarySpy).not.toHaveBeenCalled();
  });
});

describe('attempt review', () => {
  it('offers only the allowed decisions and requires a reason to withhold', async () => {
    const user = userEvent.setup();
    const decide = vi.spyOn(resultReviewService, 'decide').mockResolvedValue({
      attemptId: ATTEMPT,
      reviewId: '6f1c2d3e-0000-4000-8000-000000000008',
      decision: 'WITHHOLD',
      previousStatus: 'PENDING_REVIEW',
      reviewStatus: 'WITHHELD',
      allowedDecisions: ['APPROVE', 'DISQUALIFY'],
      rankingRecalculationQueued: true,
      reviewedAt: '2026-12-10T10:00:00Z',
    });
    await open(RESULT_REVIEW_PATHS.attempt(ATTEMPT));
    expect(await screen.findByRole('heading', { name: 'Asha Rao' })).toBeInTheDocument();
    expect(screen.getAllByText('Multiple faces').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Withhold' }));
    const dialog = await screen.findByRole('dialog', { name: 'Withhold result?' });
    await user.click(within(dialog).getByRole('button', { name: 'Withhold result' }));
    expect(
      await within(dialog).findByText('A reason is required to withhold a result.'),
    ).toBeInTheDocument();
    expect(decide).not.toHaveBeenCalled();

    await user.type(within(dialog).getByRole('textbox'), 'Multiple faces detected');
    await user.click(within(dialog).getByRole('button', { name: 'Withhold result' }));
    await waitFor(() => {
      expect(decide).toHaveBeenCalledWith(ATTEMPT, {
        decision: 'WITHHOLD',
        reason: 'Multiple faces detected',
      });
    });
    expect(decide).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText('Result withheld. Rankings are being recalculated.'),
    ).toBeInTheDocument();
  });

  it('explains a decision the server refused', async () => {
    const user = userEvent.setup();
    vi.spyOn(resultReviewService, 'decide').mockRejectedValue(
      new ApiError('conflict', { status: 409, code: 'REVIEW_TRANSITION_NOT_ALLOWED' }),
    );
    await open(RESULT_REVIEW_PATHS.attempt(ATTEMPT));
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog', { name: 'Approve result?' });
    await user.click(within(dialog).getByRole('button', { name: 'Approve result' }));
    expect(
      await within(dialog).findByText('That decision is no longer possible'),
    ).toBeInTheDocument();
  });

  it('is view-only without the publishing permission', async () => {
    signIn(['results:read']);
    await open(RESULT_REVIEW_PATHS.attempt(ATTEMPT));
    await screen.findByRole('heading', { name: 'Asha Rao' });
    for (const name of ['Approve', 'Withhold', 'Disqualify']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });
});

describe('result publication', () => {
  it('shows the blocking reasons and keeps Publish disabled', async () => {
    readinessSpy.mockResolvedValue({
      ...READY,
      ready: false,
      blockers: ['Results cannot be published because 1 attempt is still pending review.'],
    });
    await open(RESULT_REVIEW_PATHS.publish(EXAM));
    expect(
      await screen.findByText(
        'Results cannot be published because 1 attempt is still pending review.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish results' })).toBeDisabled();
  });

  it('publishes the whole exam now after confirmation, once', async () => {
    const user = userEvent.setup();
    const publish = vi.spyOn(resultReviewService, 'publish').mockResolvedValue(PUBLICATION);
    await open(RESULT_REVIEW_PATHS.publish(EXAM));
    const button = await screen.findByRole('button', { name: 'Publish results' });
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
    await user.click(button);
    const dialog = await screen
      .findByRole('alertdialog', { name: 'Publish results now?' })
      .catch(() => screen.findByRole('dialog', { name: 'Publish results now?' }));
    expect(within(dialog).getByText(/2 results will be published/)).toBeInTheDocument();
    expect(publish).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Publish results' }));
    await waitFor(() => {
      expect(publish).toHaveBeenCalledWith(EXAM, {
        scope: 'ALL',
        categoryIds: [],
        publishAt: null,
      });
    });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Version 1 published: 2 results/)).toBeInTheDocument();
  });

  it('shows the server blockers when publication is refused', async () => {
    const user = userEvent.setup();
    vi.spyOn(resultReviewService, 'publish').mockRejectedValue(
      new ApiError('conflict', {
        status: 409,
        code: 'PUBLISH_VALIDATION_FAILED',
        fieldErrors: [{ field: 'readiness', issue: '2 attempts have not finished evaluation.' }],
      }),
    );
    await open(RESULT_REVIEW_PATHS.publish(EXAM));
    const button = await screen.findByRole('button', { name: 'Publish results' });
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
    await user.click(button);
    const dialog = await screen
      .findByRole('alertdialog', { name: 'Publish results now?' })
      .catch(() => screen.findByRole('dialog', { name: 'Publish results now?' }));
    await user.click(within(dialog).getByRole('button', { name: 'Publish results' }));
    expect(await screen.findByText('Results cannot be published yet')).toBeInTheDocument();
    expect(screen.getByText('2 attempts have not finished evaluation.')).toBeInTheDocument();
  });

  it('asks for a date before scheduling', async () => {
    const user = userEvent.setup();
    const publish = vi.spyOn(resultReviewService, 'publish');
    await open(RESULT_REVIEW_PATHS.publish(EXAM));
    await user.click(await screen.findByRole('radio', { name: 'Schedule' }));
    const button = await screen.findByRole('button', { name: 'Schedule publication' });
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
    await user.click(button);
    expect(await screen.findByText('Choose the publication date.')).toBeInTheDocument();
    expect(publish).not.toHaveBeenCalled();
  });

  it('shows the publication status with pending notifications', async () => {
    statusSpy.mockResolvedValue({
      ...NOT_PUBLISHED,
      current: PUBLICATION,
      history: [PUBLICATION],
      totals: { eligibleCount: 2, publishedCount: 2, withheldCount: 1, disqualifiedCount: 0 },
    });
    await open(RESULT_REVIEW_PATHS.publish(EXAM));
    const panel = await screen.findByRole('region', { name: 'Publication status' });
    expect(await within(panel).findByText('0 sent, 2 pending')).toBeInTheDocument();
    expect(within(panel).getByText('v1')).toBeInTheDocument();
  });
});

describe('result review model', () => {
  it('keeps the list query in the URL and drops malformed values', () => {
    const query = { ...DEFAULT_QUERY, status: 'WITHHELD' as const, minPercentage: 40, page: 2 };
    expect(queryFromSearch(searchFromQuery(query))).toEqual(query);
    const bad = queryFromSearch(
      new URLSearchParams('status=NOPE&categoryId=x&minPercentage=90&maxPercentage=10&page=-1'),
    );
    expect(bad).toEqual(DEFAULT_QUERY);
  });

  it('requires a reason except to approve', () => {
    expect(reasonProblem('APPROVE', '')).toBeNull();
    expect(reasonProblem('DISQUALIFY', 'abc')).toMatch(/at least 5/);
    expect(reasonProblem('WITHHOLD', 'Copied answers')).toBeNull();
    expect(reasonProblem('WITHHOLD', 'x'.repeat(501))).toMatch(/500/);
  });

  it('reads a schedule in the organization zone and bounds it', () => {
    const now = Date.parse('2026-12-14T00:00:00Z');
    const ok = scheduleInstant({ date: '2026-12-15', time: '09:00' }, 'Asia/Kolkata', now);
    expect(ok.iso).toBe('2026-12-15T09:00:00+05:30');
    expect(
      scheduleInstant({ date: '2026-12-13', time: '09:00' }, 'Asia/Kolkata', now).problem,
    ).toMatch(/one minute/);
    expect(
      scheduleInstant({ date: '2027-06-01', time: '09:00' }, 'Asia/Kolkata', now).problem,
    ).toMatch(/90 days/);
  });
});
