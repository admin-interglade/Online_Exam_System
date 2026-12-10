import { MemoryRouter } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { NAVIGATION_ITEMS } from '@/app/routes/feature-registry';
import { router } from '@/app/routes/router';
import { PracticeSection } from '@/features/dashboards/student/sections/PracticeSection';
import { formatSubmitted } from '@/features/practice-test/practice-model';
import { useSubmitPracticeAttempt } from '@/hooks/use-practice-test';
import { ApiError } from '@/services/api/api-error';
import { practiceTestService } from '@/services/practice-test/practice-test-service';
import { publicSiteService } from '@/services/public-site/public-site-service';
import {
  parseAnalytics,
  parseStudentResults,
  studentAnalyticsParams,
  studentResultsParams,
  studentResultsService,
} from '@/services/student-results/student-results-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type SessionUser } from '@/types/auth';
import {
  type PracticeAnalytics,
  type PracticeResultSummary,
  type ResultsSummary,
  type StudentResultsPage,
  type StudentResultsQuery,
} from '@/types/student-results';

import {
  addDays,
  EMPTY_MESSAGE,
  hasFilters,
  readQuery,
  thresholdNote,
  writeQuery,
} from './results-model';

const CATEGORY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const STUDENT: SessionUser = {
  id: 'student-1',
  displayName: 'Kavya Rao',
  roles: ['STUDENT'],
  permissions: ['attempts:take', 'attempts:read', 'results:read', 'student-dashboard:view'],
  dashboard: 'STUDENT',
};

const row = (overrides: Partial<PracticeResultSummary> = {}): PracticeResultSummary => ({
  attemptId: 'att-1',
  testType: 'PRACTICE',
  categoryId: CATEGORY,
  categoryName: 'Junior',
  status: 'COMPLETED',
  submittedAt: '2026-10-29T14:45:00+05:30',
  totalQuestions: 30,
  correctCount: 22,
  incorrectCount: 5,
  unansweredCount: 3,
  score: 22,
  totalMarks: 30,
  percentage: 73.33,
  timeTakenSeconds: 1200,
  autoSubmitted: false,
  ...overrides,
});

const SUMMARY: ResultsSummary = {
  totalAttempts: 12,
  averagePercentage: 74.5,
  bestPercentage: 92,
  latestPercentage: 82,
  averageTimeTakenSeconds: 1350,
};

const EMPTY_SUMMARY: ResultsSummary = {
  totalAttempts: 0,
  averagePercentage: null,
  bestPercentage: null,
  latestPercentage: null,
  averageTimeTakenSeconds: null,
};

const page = (
  items: PracticeResultSummary[],
  meta: { page?: number; pageSize?: number; totalItems?: number; totalPages?: number } = {},
  summary: ResultsSummary = SUMMARY,
): StudentResultsPage => ({
  items,
  page: {
    page: meta.page ?? 1,
    pageSize: meta.pageSize ?? 10,
    totalItems: meta.totalItems ?? items.length,
    totalPages: meta.totalPages ?? 1,
  },
  summary,
});

const TREND: PracticeAnalytics['trend'] = [
  {
    attemptId: 't1',
    submittedAt: '2026-10-01T10:00:00+05:30',
    percentage: 60,
    score: 18,
    totalMarks: 30,
  },
  {
    attemptId: 't2',
    submittedAt: '2026-10-15T10:00:00+05:30',
    percentage: 73.33,
    score: 22,
    totalMarks: 30,
  },
];

const ANALYTICS: PracticeAnalytics = {
  trend: TREND,
  trendLimit: 50,
  sectionsAvailable: false,
  sections: [],
  topicsAvailable: true,
  topics: [
    {
      topic: 'Fractions',
      totalQuestions: 12,
      correctCount: 5,
      incorrectCount: 6,
      unansweredCount: 1,
      accuracyPercentage: 41.67,
      attempts: 3,
      level: 'WEAK',
    },
    {
      topic: 'Algebra',
      totalQuestions: 10,
      correctCount: 9,
      incorrectCount: 1,
      unansweredCount: 0,
      accuracyPercentage: 90,
      attempts: 2,
      level: 'STRONG',
    },
    {
      topic: 'Geometry',
      totalQuestions: 8,
      correctCount: 5,
      incorrectCount: 3,
      unansweredCount: 0,
      accuracyPercentage: 62.5,
      attempts: 2,
      level: 'AVERAGE',
    },
    {
      topic: 'Decimals',
      totalQuestions: 3,
      correctCount: 1,
      incorrectCount: 2,
      unansweredCount: 0,
      accuracyPercentage: 33.33,
      attempts: 1,
      level: 'INSUFFICIENT_DATA',
    },
  ],
  thresholds: { minQuestionsPerTopic: 5, strongAccuracy: 80, weakAccuracy: 60 },
  studyMaterials: [
    {
      id: 'm1',
      title: 'Fractions made easy',
      description: 'A short guide.',
      materialType: 'LINK',
      url: 'https://example.org/fractions',
    },
  ],
};

async function renderAt(url: string) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

function mockHistory(
  history: StudentResultsPage = page([row()]),
  analytics: PracticeAnalytics = ANALYTICS,
) {
  const fetchResults = vi.spyOn(studentResultsService, 'fetchResults').mockResolvedValue(history);
  const fetchAnalytics = vi
    .spyOn(studentResultsService, 'fetchAnalytics')
    .mockResolvedValue(analytics);
  return { fetchResults, fetchAnalytics };
}

beforeEach(() => {
  queryClient.clear();
  store.dispatch(sessionEstablished(STUDENT));
  vi.spyOn(publicSiteService, 'fetchCategories').mockResolvedValue([
    { id: CATEGORY, name: 'Junior', appliesTo: 'Grades 3-4' },
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

const FULL_QUERY: StudentResultsQuery = {
  testType: 'PRACTICE',
  categoryId: CATEGORY,
  page: 2,
  pageSize: 20,
  from: '2026-10-01',
  to: '2026-10-31',
  sortBy: 'score',
  sortOrder: 'asc',
};

describe('history query in the URL', () => {
  it('reads valid filters, sort and page, and falls back to defaults for anything unreadable', () => {
    expect(
      readQuery(
        new URLSearchParams(
          `type=PRACTICE&category=${CATEGORY}&from=2026-10-01&to=2026-10-31&sort=score&order=asc&page=2&pageSize=20`,
        ),
      ),
    ).toEqual(FULL_QUERY);
    expect(
      readQuery(
        new URLSearchParams(
          'type=EXAM&category=not-a-uuid&from=2026-13-40&to=x&sort=name&order=sideways&page=-2&pageSize=7',
        ),
      ),
    ).toEqual({
      testType: 'PRACTICE',
      categoryId: null,
      page: 1,
      pageSize: 10,
      from: null,
      to: null,
      sortBy: 'submittedAt',
      sortOrder: 'desc',
    });
    // A reversed range is dropped as a pair.
    expect(readQuery(new URLSearchParams('from=2026-10-31&to=2026-10-01'))).toMatchObject({
      from: null,
      to: null,
    });
  });

  it('writes only what differs from the defaults, so the URL stays short', () => {
    expect(writeQuery(readQuery(new URLSearchParams()))).toEqual(new URLSearchParams());
    const query: StudentResultsQuery = {
      ...FULL_QUERY,
      page: 3,
      sortBy: 'percentage',
    };
    expect(writeQuery(query).toString()).toBe(
      `category=${CATEGORY}&from=2026-10-01&to=2026-10-31&sort=percentage&order=asc&pageSize=20&page=3`,
    );
    expect(hasFilters(query)).toBe(true);
    const bare = { ...query, from: null, to: null, categoryId: null };
    expect(hasFilters(bare)).toBe(false);
    // Sorting and paging are not filters.
    const sorted: StudentResultsQuery = { ...bare, sortBy: 'score', page: 4 };
    expect(hasFilters(sorted)).toBe(false);
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('sends the filters as the backend names them, and the dates only as a pair', () => {
    expect(studentResultsParams(FULL_QUERY)).toEqual({
      testType: 'PRACTICE',
      page: 2,
      pageSize: 20,
      sortBy: 'score',
      sortOrder: 'asc',
      categoryId: CATEGORY,
      fromDate: '2026-10-01',
      toDate: '2026-10-31',
    });
    expect(studentResultsParams({ ...FULL_QUERY, categoryId: null, from: null, to: null })).toEqual(
      {
        testType: 'PRACTICE',
        page: 2,
        pageSize: 20,
        sortBy: 'score',
        sortOrder: 'asc',
      },
    );
    // The analytics use the filters only: no paging and no sorting.
    expect(
      studentAnalyticsParams({ categoryId: CATEGORY, from: '2026-10-01', to: '2026-10-31' }),
    ).toEqual({ categoryId: CATEGORY, fromDate: '2026-10-01', toDate: '2026-10-31' });
    expect(studentAnalyticsParams({ categoryId: null, from: null, to: null })).toEqual({});
  });
});

describe('history and analytics parsers', () => {
  const ITEM = {
    attemptId: 'att-1',
    testType: 'PRACTICE',
    categoryId: null,
    categoryName: 'Junior',
    status: 'COMPLETED',
    submittedAt: '2026-10-29T14:45:00+05:30',
    totalQuestions: 30,
    correctCount: 22,
    incorrectCount: 5,
    unansweredCount: 3,
    score: 22,
    totalMarks: 30,
    percentage: 73.33,
    timeTakenSeconds: 1200,
    autoSubmitted: false,
  };
  const META = {
    pagination: { page: 1, pageSize: 10, totalItems: 1, totalPages: 1 },
    summary: {
      totalAttempts: 1,
      averagePercentage: 73.33,
      bestPercentage: 73.33,
      latestPercentage: 73.33,
      averageTimeTakenSeconds: 1200,
    },
  };

  it('reads items, the pagination meta and the summary', () => {
    const parsed = parseStudentResults({ data: [ITEM], meta: META });
    expect(parsed.items[0]).toMatchObject({ attemptId: 'att-1', percentage: 73.33, score: 22 });
    expect(parsed.page).toEqual({ page: 1, pageSize: 10, totalItems: 1, totalPages: 1 });
    expect(parsed.summary).toEqual(META.summary);
  });

  it('reads an empty summary as nulls, never as zeros', () => {
    const parsed = parseStudentResults({
      data: [],
      meta: { ...META, summary: { ...EMPTY_SUMMARY } },
    });
    expect(parsed.summary).toEqual(EMPTY_SUMMARY);
  });

  it('treats a broken item, summary or meta as a broken response', () => {
    expect(() =>
      parseStudentResults({ data: [{ ...ITEM, score: undefined }], meta: META }),
    ).toThrow(ApiError);
    expect(() =>
      parseStudentResults({ data: [{ ...ITEM, status: 'IN_PROGRESS' }], meta: META }),
    ).toThrow(ApiError);
    expect(() => parseStudentResults({ data: [ITEM] })).toThrow(ApiError);
    expect(() =>
      parseStudentResults({ data: [ITEM], meta: { pagination: META.pagination } }),
    ).toThrow(ApiError);
    expect(() =>
      parseStudentResults({
        data: [ITEM],
        meta: { ...META, summary: { ...META.summary, averagePercentage: 'x' } },
      }),
    ).toThrow(ApiError);
  });

  const RAW = {
    trend: [
      {
        attemptId: 't1',
        submittedAt: '2026-10-01T10:00:00Z',
        percentage: 80,
        score: 24,
        totalMarks: 30,
      },
    ],
    trendLimit: 50,
    sectionsAvailable: false,
    sections: [],
    topicsAvailable: true,
    topics: [
      {
        topic: 'Fractions',
        totalQuestions: 12,
        correctCount: 7,
        incorrectCount: 4,
        unansweredCount: 1,
        accuracyPercentage: 58.33,
        attempts: 3,
        level: 'WEAK',
      },
    ],
    thresholds: { minQuestionsPerTopic: 5, strongAccuracy: 80, weakAccuracy: 60 },
    studyMaterials: [
      {
        id: 'm1',
        title: 'T',
        description: null,
        materialType: 'LINK',
        url: 'https://example.org/a',
      },
    ],
  };

  it('reads the analytics exactly as sent, keeping the trend order', () => {
    const analytics = parseAnalytics({
      data: {
        ...RAW,
        trend: [
          {
            attemptId: 'b',
            submittedAt: '2026-10-05T10:00:00Z',
            percentage: 50,
            score: 15,
            totalMarks: 30,
          },
          {
            attemptId: 'a',
            submittedAt: '2026-10-01T10:00:00Z',
            percentage: 80,
            score: 24,
            totalMarks: 30,
          },
        ],
      },
    });
    expect(analytics.trend.map((point) => point.attemptId)).toEqual(['b', 'a']);
    expect(analytics.topics[0]).toMatchObject({
      topic: 'Fractions',
      level: 'WEAK',
      accuracyPercentage: 58.33,
    });
    expect(analytics.thresholds).toEqual({
      minQuestionsPerTopic: 5,
      strongAccuracy: 80,
      weakAccuracy: 60,
    });
    expect(analytics.sectionsAvailable).toBe(false);
  });

  it('refuses a broken analytics response, but never fails because of materials or sections', () => {
    expect(() => parseAnalytics({ data: { ...RAW, topics: [{ topic: 'X' }] } })).toThrow(ApiError);
    expect(() =>
      parseAnalytics({ data: { ...RAW, topics: [{ ...RAW.topics[0], level: 'OKAY' }] } }),
    ).toThrow(ApiError);
    expect(() => parseAnalytics({ data: { ...RAW, thresholds: {} } })).toThrow(ApiError);
    const { studyMaterials: _omitted, ...withoutMaterials } = RAW;
    expect(parseAnalytics({ data: withoutMaterials }).studyMaterials).toEqual([]);
    expect(
      parseAnalytics({ data: { ...RAW, studyMaterials: [{ id: 'x' }, ...RAW.studyMaterials] } })
        .studyMaterials,
    ).toHaveLength(1);
    expect(parseAnalytics({ data: { ...RAW, sections: [{ nope: 1 }, 5] } }).sections).toEqual([]);
    expect(
      parseAnalytics({
        data: {
          ...RAW,
          sectionsAvailable: true,
          sections: [{ sectionName: 'Maths', accuracyPercentage: 70 }],
        },
      }).sections,
    ).toEqual([{ sectionName: 'Maths', accuracyPercentage: 70 }]);
  });

  it('explains the thresholds in words', () => {
    expect(thresholdNote({ minQuestionsPerTopic: 5, strongAccuracy: 80, weakAccuracy: 60 })).toBe(
      'A topic is rated once at least 5 questions are included. Strong is 80% accuracy or higher; below 60% needs improvement.',
    );
  });
});

describe('Practice history page', () => {
  it('is titled Practice history and lists completed tests with their numbers and actions', async () => {
    const { fetchResults } = mockHistory(
      page([
        row(),
        row({
          attemptId: 'att-2',
          categoryName: 'Senior',
          percentage: 50,
          score: 15,
          autoSubmitted: true,
        }),
      ]),
    );
    await renderAt('/app/student/results');
    expect(
      await screen.findByRole('heading', { name: 'Practice history', level: 1 }),
    ).toBeInTheDocument();

    const list = await screen.findByRole('list', { name: 'Practice test history' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    const first = within(rows[0] as HTMLElement);
    expect(first.getByText('Practice test: Junior')).toBeInTheDocument();
    expect(first.getByText(formatSubmitted('2026-10-29T14:45:00+05:30'))).toBeInTheDocument();
    expect(first.getByText('22 of 30')).toBeInTheDocument();
    expect(first.getByText('73.33%')).toBeInTheDocument();
    expect(first.getByText('20 min 00 sec')).toBeInTheDocument();
    expect(first.getByText('Completed')).toBeInTheDocument();
    expect(first.getByRole('link', { name: /View results/ })).toHaveAttribute(
      'href',
      '/app/practice/att-1/result',
    );
    expect(first.getByRole('link', { name: /Review answers/ })).toHaveAttribute(
      'href',
      '/app/practice/att-1/review',
    );
    expect(within(rows[1] as HTMLElement).getByText('Submitted automatically')).toBeInTheDocument();
    // Every value is labelled, so a narrow screen shows readable cards, not bare numbers.
    for (const label of ['Submitted', 'Score', 'Percentage', 'Time taken', 'Status']) {
      expect(
        within(rows[0] as HTMLElement).getByText(label, { selector: 'dt' }),
      ).toBeInTheDocument();
    }
    expect(fetchResults).toHaveBeenCalledTimes(1);
    expect(fetchResults.mock.calls[0]?.[0]).toEqual({
      testType: 'PRACTICE',
      categoryId: null,
      page: 1,
      pageSize: 10,
      from: null,
      to: null,
      sortBy: 'submittedAt',
      sortOrder: 'desc',
    });
  });

  it('shows the summary figures from the backend', async () => {
    mockHistory();
    await renderAt('/app/student/results');
    const summary = await screen.findByRole('region', { name: 'Practice summary' });
    const card = (label: string) =>
      within(within(summary).getByText(label, { selector: 'dt' }).closest('div') as HTMLElement);
    expect(card('Practice tests completed').getByText('12')).toBeInTheDocument();
    expect(card('Average score').getByText('74.5%')).toBeInTheDocument();
    expect(card('Best score').getByText('92%')).toBeInTheDocument();
    expect(card('Latest score').getByText('82%')).toBeInTheDocument();
    expect(card('Average time taken').getByText('22 min 30 sec')).toBeInTheDocument();
  });

  it('shows a dash, never null or NaN, for a figure the backend left out', async () => {
    mockHistory(page([], {}, EMPTY_SUMMARY));
    await renderAt(`/app/student/results?category=${CATEGORY}`);
    const summary = await screen.findByRole('region', { name: 'Practice summary' });
    expect(within(summary).getAllByText('—')).toHaveLength(4);
    expect(within(summary).getByText('0')).toBeInTheDocument();
    expect(summary).not.toHaveTextContent(/null|undefined|NaN/);
    expect(await screen.findByText('No results match these filters')).toBeInTheDocument();
  });

  it('keeps the filters, sort and page in the URL and asks for them', async () => {
    const { fetchResults, fetchAnalytics } = mockHistory(
      page([row()], { page: 2, pageSize: 20, totalItems: 41, totalPages: 3 }),
    );
    await renderAt(
      `/app/student/results?category=${CATEGORY}&from=2026-10-01&to=2026-10-31&sort=score&order=asc&page=2&pageSize=20`,
    );
    await screen.findByRole('list', { name: 'Practice test history' });
    expect(fetchResults.mock.calls[0]?.[0]).toEqual(FULL_QUERY);
    // The analytics follow the filters, not the page or the sort.
    await waitFor(() => {
      expect(fetchAnalytics).toHaveBeenCalled();
    });
    expect(fetchAnalytics.mock.calls[0]?.[0]).toEqual({
      categoryId: CATEGORY,
      from: '2026-10-01',
      to: '2026-10-31',
    });
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'page');
  });

  it('filters by category and sorts by score, resetting to page 1', async () => {
    mockHistory(page([row()], { page: 1, pageSize: 10, totalItems: 25, totalPages: 3 }));
    const user = userEvent.setup();
    await renderAt('/app/student/results?page=2');
    await screen.findByRole('list', { name: 'Practice test history' });

    await user.click(screen.getByRole('combobox', { name: 'Category' }));
    await user.click(await screen.findByRole('option', { name: 'Junior' }));
    await waitFor(() => {
      expect(router.state.location.search).toBe(`?category=${CATEGORY}`);
    });

    await user.click(screen.getByRole('combobox', { name: 'Sort by' }));
    await user.click(await screen.findByRole('option', { name: 'Score' }));
    await waitFor(() => {
      expect(router.state.location.search).toBe(`?category=${CATEGORY}&sort=score`);
    });

    await user.click(screen.getByRole('combobox', { name: 'Order' }));
    await user.click(await screen.findByRole('option', { name: 'Lowest first' }));
    await waitFor(() => {
      expect(router.state.location.search).toBe(`?category=${CATEGORY}&sort=score&order=asc`);
    });
  });

  it('keeps the filters when moving between pages', async () => {
    const { fetchResults } = mockHistory(
      page([row()], { page: 1, pageSize: 10, totalItems: 25, totalPages: 3 }),
    );
    const user = userEvent.setup();
    await renderAt('/app/student/results?from=2026-10-01&to=2026-10-31&sort=score');
    await screen.findByRole('list', { name: 'Practice test history' });
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => {
      expect(router.state.location.search).toBe('?from=2026-10-01&to=2026-10-31&sort=score&page=2');
    });
    await waitFor(() => {
      expect(fetchResults).toHaveBeenLastCalledWith(
        expect.objectContaining({
          page: 2,
          from: '2026-10-01',
          to: '2026-10-31',
          sortBy: 'score',
        }),
        expect.anything(),
      );
    });
  });

  it('applies a date preset and clears the filters again', async () => {
    mockHistory();
    const user = userEvent.setup();
    await renderAt('/app/student/results');
    await screen.findByRole('list', { name: 'Practice test history' });
    await user.click(screen.getByRole('button', { name: 'Last 7 days' }));
    await waitFor(() => {
      expect(router.state.location.search).toMatch(
        /^\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/,
      );
    });
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => {
      expect(router.state.location.search).toBe('');
    });
  });

  it('shows the exact empty message, no summary and no analytics, when there is no history', async () => {
    const { fetchAnalytics } = mockHistory(page([], {}, EMPTY_SUMMARY));
    await renderAt('/app/student/results');
    expect(await screen.findByText(EMPTY_MESSAGE)).toBeInTheDocument();
    expect(EMPTY_MESSAGE).toBe(
      "You haven't completed any practice tests yet. Start a practice test to track your progress and identify areas for improvement.",
    );
    expect(screen.getByRole('link', { name: /Start Practice Test/ })).toHaveAttribute(
      'href',
      '/app/practice',
    );
    expect(screen.queryByRole('region', { name: 'Practice summary' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Progress and performance' })).toBeNull();
    expect(fetchAnalytics).not.toHaveBeenCalled();
  });

  it('explains a failure and retries', async () => {
    const fetchResults = vi
      .spyOn(studentResultsService, 'fetchResults')
      .mockRejectedValueOnce(new ApiError('server', { status: 500 }))
      .mockRejectedValueOnce(new ApiError('server', { status: 500 }))
      .mockRejectedValueOnce(new ApiError('server', { status: 500 }))
      .mockResolvedValue(page([row()]));
    vi.spyOn(studentResultsService, 'fetchAnalytics').mockResolvedValue(ANALYTICS);
    const user = userEvent.setup();
    await renderAt('/app/student/results');
    expect(
      await screen.findByText('Your practice history could not be loaded', undefined, {
        timeout: 10_000,
      }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Try again/ }));
    expect(await screen.findByText('Practice test: Junior')).toBeInTheDocument();
    expect(fetchResults).toHaveBeenCalledTimes(4);
  }, 20_000);

  it('shows a permission message without a retry', async () => {
    vi.spyOn(studentResultsService, 'fetchResults').mockRejectedValue(
      new ApiError('forbidden', { status: 403 }),
    );
    const fetchAnalytics = vi.spyOn(studentResultsService, 'fetchAnalytics');
    await renderAt('/app/student/results');
    expect(
      await screen.findByText('You do not have permission to view results.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Try again/ })).toBeNull();
    expect(fetchAnalytics).not.toHaveBeenCalled();
  });
});

describe('Practice history analytics', () => {
  const analyticsRegion = () => screen.findByRole('region', { name: 'Progress and performance' });

  it('draws the trend in the order sent, with values on hover and focus and a table alternative', async () => {
    // Deliberately not chronological: the chart must not re-sort what the backend sent.
    const newer = TREND[1] as PracticeAnalytics['trend'][number];
    const older = TREND[0] as PracticeAnalytics['trend'][number];
    mockHistory(page([row()]), { ...ANALYTICS, trend: [newer, older] });
    const user = userEvent.setup();
    await renderAt('/app/student/results');
    const region = await analyticsRegion();
    const chart = within(region).getByRole('group', { name: /Score \(percentage\)/ });
    const points = within(chart).getAllByRole('img');
    expect(points).toHaveLength(2);
    const newerText = `${formatSubmitted(newer.submittedAt)} (22 of 30 marks): 73.33%`;
    const olderText = `${formatSubmitted(older.submittedAt)} (18 of 30 marks): 60%`;
    expect(points[0]).toHaveAccessibleName(newerText);
    expect(points[1]).toHaveAccessibleName(olderText);

    // Hover shows the date, percentage and score; focus does too (keyboard users).
    await user.hover(points[0] as Element);
    expect(within(region).getByText(newerText, { selector: '[aria-live]' })).toBeInTheDocument();
    await user.unhover(points[0] as Element);
    act(() => {
      (points[1] as HTMLElement).focus();
    });
    expect(
      await within(region).findByText(olderText, { selector: '[aria-live]' }),
    ).toBeInTheDocument();

    // The same values as a table, in the same order, with a toggle to show it.
    const table = within(region).getByRole('table', { name: /Score \(percentage\)/ });
    const bodyRows = within(table).getAllByRole('row').slice(1);
    expect(bodyRows[0]).toHaveTextContent('73.33%');
    expect(bodyRows[1]).toHaveTextContent('60%');
    const toggle = within(region).getByRole('button', { name: 'Show data table' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(within(region).getByRole('button', { name: 'Hide data table' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('asks for at least two practice tests before showing a trend', async () => {
    mockHistory(page([row()]), {
      ...ANALYTICS,
      trend: [TREND[0] as PracticeAnalytics['trend'][number]],
    });
    await renderAt('/app/student/results');
    const region = await analyticsRegion();
    expect(
      within(region).getByText('Complete at least 2 practice tests to see a trend.'),
    ).toBeInTheDocument();
    expect(within(region).queryByRole('group', { name: /Score \(percentage\)/ })).toBeNull();
  });

  it('says plainly that sections do not exist for practice tests', async () => {
    mockHistory();
    await renderAt('/app/student/results');
    const region = await analyticsRegion();
    expect(
      within(region).getByText('Section-wise performance is not available for practice tests.'),
    ).toBeInTheDocument();
  });

  it('rates every topic in words, lists the weak ones and explains the thresholds', async () => {
    mockHistory();
    await renderAt('/app/student/results');
    const region = await analyticsRegion();
    const weak = within(region).getByRole('region', { name: 'Topics that may need improvement' });
    const items = within(weak).getAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('Fractions: 41.67% accuracy (5 of 12 correct)');

    expect(
      within(region).getByText(
        'A topic is rated once at least 5 questions are included. Strong is 80% accuracy or higher; below 60% needs improvement.',
      ),
    ).toBeInTheDocument();

    const table = within(region).getByRole('table', { name: 'Performance in each topic' });
    const rowOf = (topic: string) =>
      within(within(table).getByRole('row', { name: new RegExp(topic) }));
    expect(rowOf('Fractions').getByText('Needs improvement')).toBeInTheDocument();
    expect(rowOf('Algebra').getByText('Strong')).toBeInTheDocument();
    expect(rowOf('Geometry').getByText('Average')).toBeInTheDocument();
    expect(rowOf('Decimals').getByText('Not enough data')).toBeInTheDocument();
    expect(rowOf('Algebra').getByText('90%')).toBeInTheDocument();
    expect(rowOf('Algebra').getByRole('progressbar', { name: 'Algebra accuracy' })).toHaveAttribute(
      'value',
      '90',
    );
    // The counts are numbers too, not only a bar.
    expect(rowOf('Fractions').getAllByRole('cell')[0]).toHaveTextContent('12');
  });

  it('says so when no topic needs improvement', async () => {
    mockHistory(page([row()]), {
      ...ANALYTICS,
      topics: ANALYTICS.topics.filter((topic) => topic.level === 'STRONG'),
    });
    await renderAt('/app/student/results');
    const region = await analyticsRegion();
    expect(
      within(region).getByText('No topic is rated as needing improvement right now.'),
    ).toBeInTheDocument();
  });

  it('says there is not enough data when no topic has enough questions', async () => {
    mockHistory(page([row()]), {
      ...ANALYTICS,
      topics: ANALYTICS.topics.filter((topic) => topic.level === 'INSUFFICIENT_DATA'),
    });
    await renderAt('/app/student/results');
    const region = await analyticsRegion();
    expect(
      within(region).getByText('There is not enough data yet to rate any topic.'),
    ).toBeInTheDocument();
  });

  it('says topic analytics are not available when the backend has no topic data', async () => {
    mockHistory(page([row()]), { ...ANALYTICS, topicsAvailable: false, topics: [] });
    await renderAt('/app/student/results');
    const region = await analyticsRegion();
    expect(
      within(region).getByText(
        'Topic-level analytics are not available yet. More completed practice tests with topic data are required.',
      ),
    ).toBeInTheDocument();
    expect(within(region).queryByRole('table', { name: 'Performance in each topic' })).toBeNull();
  });

  it('links study materials only when the address is a safe https URL', async () => {
    mockHistory(page([row()]), {
      ...ANALYTICS,
      studyMaterials: [
        ...ANALYTICS.studyMaterials,
        {
          id: 'm2',
          title: 'Script',
          description: null,
          materialType: 'LINK',
          url: 'javascript:alert(1)',
        },
        {
          id: 'm3',
          title: 'Plain http',
          description: null,
          materialType: 'LINK',
          url: 'http://example.org/x',
        },
      ],
    });
    await renderAt('/app/student/results');
    const region = await analyticsRegion();
    const materials = within(region).getByRole('region', { name: 'Related study materials' });
    const link = within(materials).getByRole('link', { name: /View study material/ });
    expect(link).toHaveAttribute('href', 'https://example.org/fractions');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(materials).getAllByRole('link')).toHaveLength(1);
    expect(within(materials).getAllByText('This material has no safe link to open.')).toHaveLength(
      2,
    );
  });

  it('shows an empty state for study materials when there are none', async () => {
    mockHistory(page([row()]), { ...ANALYTICS, studyMaterials: [] });
    await renderAt('/app/student/results');
    const region = await analyticsRegion();
    expect(within(region).getByText('No related study materials available.')).toBeInTheDocument();
  });

  it('keeps the history on screen when the analytics fail, with a retry of their own', async () => {
    vi.spyOn(studentResultsService, 'fetchResults').mockResolvedValue(page([row()]));
    const fetchAnalytics = vi
      .spyOn(studentResultsService, 'fetchAnalytics')
      .mockRejectedValueOnce(new ApiError('server', { status: 500 }))
      .mockRejectedValueOnce(new ApiError('server', { status: 500 }))
      .mockRejectedValueOnce(new ApiError('server', { status: 500 }))
      .mockResolvedValue(ANALYTICS);
    const user = userEvent.setup();
    await renderAt('/app/student/results');
    expect(
      await screen.findByText('Your progress could not be loaded', undefined, {
        timeout: 10_000,
      }),
    ).toBeInTheDocument();
    // The summary and the list are still there.
    expect(screen.getByRole('region', { name: 'Practice summary' })).toBeInTheDocument();
    expect(screen.getByText('Practice test: Junior')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Try again/ }));
    expect(await analyticsRegion()).toBeInTheDocument();
    expect(fetchAnalytics).toHaveBeenCalledTimes(4);
    expect(screen.getByText('Practice test: Junior')).toBeInTheDocument();
  }, 20_000);

  it('shows a loading state of its own while the history is already on screen', async () => {
    vi.spyOn(studentResultsService, 'fetchResults').mockResolvedValue(page([row()]));
    vi.spyOn(studentResultsService, 'fetchAnalytics').mockReturnValue(new Promise(() => undefined));
    await renderAt('/app/student/results');
    expect(await screen.findByLabelText('Loading your progress')).toBeInTheDocument();
    expect(screen.getByText('Practice test: Junior')).toBeInTheDocument();
  });
});

describe('Practice history refresh and links', () => {
  it('refreshes the history, summary and analytics when a practice test is submitted', async () => {
    vi.spyOn(practiceTestService, 'submit').mockResolvedValue();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useSubmitPracticeAttempt('att-1'), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    });
    await act(async () => {
      await result.current.mutateAsync();
    });
    const keys = invalidate.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey));
    // One prefix covers both the list (with its summary) and the analytics.
    expect(keys).toContain(JSON.stringify(['student', 'results']));
  });

  it('is linked from the student dashboard practice card', () => {
    render(
      <MemoryRouter>
        <PracticeSection practice={null} level={null} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Practice history' })).toHaveAttribute(
      'href',
      '/app/student/results',
    );
  });

  it('is in the student navigation as Practice history, for students with results access only', () => {
    const item = NAVIGATION_ITEMS.find((entry) => entry.id === 'student-results');
    expect(item).toMatchObject({ label: 'Practice history', to: '/app/student/results' });
    expect(item?.access).toEqual({ anyRole: ['STUDENT'], allPermissions: ['results:read'] });
    const order = (id: string) => NAVIGATION_ITEMS.findIndex((entry) => entry.id === id);
    expect(order('student-results')).toBeGreaterThan(order('practice-test'));
  });
});

describe('Practice history route access', () => {
  it('sends a visitor to sign in and an admin to the unauthorized page', async () => {
    const { fetchResults, fetchAnalytics } = mockHistory();
    store.dispatch(sessionCleared());
    await renderAt('/app/student/results');
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/login');
    });
    expect(fetchResults).not.toHaveBeenCalled();

    queryClient.clear();
    store.dispatch(
      sessionEstablished({
        ...STUDENT,
        roles: ['PORTAL_ADMIN'],
        permissions: ['results:read'],
        dashboard: 'PORTAL_ADMIN',
      }),
    );
    await act(() => router.navigate('/app/student/results'));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/unauthorized');
    });
    expect(fetchResults).not.toHaveBeenCalled();
    expect(fetchAnalytics).not.toHaveBeenCalled();
  });
});
