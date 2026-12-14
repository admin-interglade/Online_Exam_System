import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { leaderboardService } from '@/services/leaderboard/leaderboard-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import {
  type Leaderboard,
  type LeaderboardOptions,
  type LeaderboardRules,
  type LeaderboardStatus,
} from '@/types/leaderboard';

import {
  DEFAULT_QUERY,
  problemOf,
  queryFromSearch,
  type RuleDraft,
  searchFromQuery,
  validateRuleDrafts,
  withFilters,
} from './leaderboard-model';
import { LEADERBOARD_PATHS } from './paths';

vi.setConfig({ testTimeout: 30_000 });

const EXAM = 'exam-1';

const board = (over: Partial<Leaderboard> = {}): Leaderboard => ({
  filters: {
    examCycleId: '2026-27',
    level: 'LEVEL_1',
    levelName: 'Level 1',
    scope: 'OVERALL',
    categoryId: null,
    schoolId: null,
    regionId: null,
  },
  ranking: [
    {
      rank: 1,
      studentName: 'Te*** Pa***',
      schoolName: 'School A',
      score: 342,
      percentage: 97.71,
      isCurrentStudent: false,
    },
    {
      rank: 2,
      studentName: 'Ka*** Ra***',
      schoolName: 'School B',
      score: 338,
      percentage: 96.57,
      isCurrentStudent: false,
    },
  ],
  pagination: { page: 1, pageSize: 20, totalItems: 2500, totalPages: 125 },
  studentPosition: {
    rank: 1842,
    score: 201,
    percentage: 57.43,
    percentile: 26.4,
    totalRanked: 2500,
    isInsideCurrentPage: false,
  },
  rankingVersion: 3,
  publishedAt: '2026-12-01T10:00:00Z',
  privacy: { displayNameMode: 'MASKED', showSchool: true },
  ...over,
});

const OPTIONS: LeaderboardOptions = {
  leaderboards: [
    { examCycleId: '2026-27', level: 'LEVEL_1', levelName: 'Level 1', publishedAt: null },
  ],
  selected: { examCycleId: '2026-27', level: 'LEVEL_1' },
  categories: [{ id: 'cat-1', name: 'Junior' }],
  schools: [{ id: 'school-a', name: 'School A' }],
  regions: [{ id: 'Maharashtra', name: 'Maharashtra' }],
  scopes: ['OVERALL', 'LEVEL', 'SCHOOL', 'CATEGORY', 'REGION'],
};

async function open(url: string) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

function signIn(role: 'STUDENT' | 'ORGANIZATION_ADMIN', permissions: string[]) {
  store.dispatch(
    sessionEstablished({
      id: `${role}-1`,
      displayName: role === 'STUDENT' ? 'Tejas Patil' : 'Org Admin',
      roles: [role],
      permissions,
      dashboard: role,
    }),
  );
}

beforeEach(() => {
  queryClient.clear();
  // jsdom does not lay out, so it has no scrollIntoView.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('leaderboard model', () => {
  it('round-trips the query through the URL and ignores malformed values', () => {
    const query = { ...DEFAULT_QUERY, scope: 'SCHOOL' as const, schoolId: 's1', page: 3 };
    expect(queryFromSearch(searchFromQuery(query))).toEqual(query);
    expect(queryFromSearch(new URLSearchParams('scope=GLOBAL&page=-2&pageSize=7'))).toEqual(
      DEFAULT_QUERY,
    );
  });

  it('goes back to page 1 on any filter change and clears group filters on a new cycle', () => {
    const query = { ...DEFAULT_QUERY, examCycleId: '2025-26', schoolId: 's1', page: 4 };
    expect(withFilters(query, { scope: 'CATEGORY' })).toMatchObject({ page: 1, schoolId: 's1' });
    expect(withFilters(query, { examCycleId: '2026-27' })).toMatchObject({
      page: 1,
      schoolId: null,
    });
  });

  it('maps server errors to screen states', () => {
    const unpublished = new ApiError('conflict', { code: 'LEADERBOARD_NOT_PUBLISHED' });
    expect(problemOf(unpublished)).toEqual({
      kind: 'unpublished',
      message: 'Leaderboard is not available yet.',
    });
    const invalid = new ApiError('validation', {
      code: 'LEADERBOARD_FILTER_INVALID',
      fieldErrors: [{ field: 'query.schoolId', issue: 'No ranked student matches.' }],
    });
    expect(problemOf(invalid)).toEqual({
      kind: 'invalid-filter',
      message: 'No ranked student matches.',
    });
    expect(problemOf(new ApiError('network')).kind).toBe('network');
  });

  it('validates rule drafts like the backend', () => {
    const draft = (over: Partial<RuleDraft>): RuleDraft => ({
      key: Math.random().toString(),
      field: 'TOTAL_SCORE',
      direction: 'DESC',
      priority: '1',
      sectionPosition: '',
      ...over,
    });
    const checks = validateRuleDrafts([
      draft({ field: 'TIME_TAKEN', direction: 'ASC' }),
      draft({ field: 'SECTION_SCORE' }),
    ]);
    expect(checks.rows[1]).toMatchObject({
      priority: expect.stringMatching(/different priority/) as string,
      sectionPosition: expect.stringMatching(/section/) as string,
    });
    expect(checks.form).toMatch(/Total score or Percentage/);
    expect(validateRuleDrafts([draft({}), draft({ field: 'TIME_TAKEN', priority: '2' })])).toEqual({
      rows: [{}, {}],
      form: null,
    });
  });
});

describe('student leaderboard', () => {
  beforeEach(() => {
    signIn('STUDENT', ['results:read']);
    vi.spyOn(leaderboardService, 'options').mockResolvedValue(OPTIONS);
  });

  it('says the leaderboard is not available before publication', async () => {
    vi.spyOn(leaderboardService, 'leaderboard').mockRejectedValue(
      new ApiError('conflict', { status: 409, code: 'LEADERBOARD_NOT_PUBLISHED' }),
    );
    await open(LEADERBOARD_PATHS.student);
    expect(await screen.findByText('Leaderboard is not available yet.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows the served page and a separate My Rank section when outside the page', async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(leaderboardService, 'leaderboard').mockResolvedValue(board());
    await open(LEADERBOARD_PATHS.student);

    const table = await screen.findByRole('table');
    expect(within(table).getByText('Te*** Pa***')).toBeInTheDocument();
    expect(within(table).getByText('97.71%')).toBeInTheDocument();
    const myRank = screen.getByRole('region', { name: 'Your rank' });
    expect(within(myRank).getByText('1842')).toBeInTheDocument();
    expect(within(myRank).getByText('57.43%')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'My rank' }));
    expect(myRank).toHaveFocus();

    // Next page keeps the scope and filters and asks only for that page.
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => {
      expect(spy).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, pageSize: 20, scope: 'OVERALL' }),
        expect.anything(),
      );
    });
  });

  it('highlights the student’s own row when it is on the page', async () => {
    vi.spyOn(leaderboardService, 'leaderboard').mockResolvedValue(
      board({
        ranking: [
          {
            rank: 1,
            studentName: 'Te*** Pa***',
            schoolName: 'School A',
            score: 342,
            percentage: 97.71,
            isCurrentStudent: true,
          },
        ],
        studentPosition: {
          rank: 1,
          score: 342,
          percentage: 97.71,
          percentile: 100,
          totalRanked: 2500,
          isInsideCurrentPage: true,
        },
      }),
    );
    await open(LEADERBOARD_PATHS.student);
    const row = (await screen.findByText('You')).closest('tr');
    expect(row).toHaveAttribute('aria-current', 'true');
    expect(screen.queryByRole('region', { name: 'Your rank' })).not.toBeInTheDocument();
  });

  it('sends the filters held in the URL and explains an invalid combination', async () => {
    const spy = vi.spyOn(leaderboardService, 'leaderboard').mockRejectedValue(
      new ApiError('validation', {
        status: 400,
        code: 'LEADERBOARD_FILTER_INVALID',
        fieldErrors: [{ field: 'query.schoolId', issue: 'No ranked student matches this value.' }],
      }),
    );
    await open(`${LEADERBOARD_PATHS.student}?scope=SCHOOL&schoolId=school-x&page=3`);
    expect(await screen.findByText('No ranked student matches this value.')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'SCHOOL', schoolId: 'school-x', page: 3 }),
      expect.anything(),
    );
  });
});

const STATUS: LeaderboardStatus = {
  examId: EXAM,
  examCycle: '2026-27',
  level: 'LEVEL_1',
  levelName: 'Level 1',
  exams: [{ examId: EXAM, title: 'Olympiad' }],
  eligibleResults: 2500,
  latest: {
    rankingVersion: 3,
    status: 'COMPLETED',
    processedStudents: 2500,
    ruleVersion: 1,
    startedAt: '2026-12-01T10:00:00Z',
    completedAt: '2026-12-01T10:00:09Z',
    publishedAt: null,
    error: null,
  },
  published: null,
  canCalculate: true,
  canPublish: true,
  resultsChangedSinceCalculation: false,
  blockers: [],
};

const RULES: LeaderboardRules = {
  examId: EXAM,
  level: 'LEVEL_1',
  levelName: 'Level 1',
  ruleVersion: 1,
  isDefault: false,
  rules: [
    { field: 'TOTAL_SCORE', direction: 'DESC', priority: 1, sectionPosition: null },
    { field: 'TIME_TAKEN', direction: 'ASC', priority: 2, sectionPosition: null },
  ],
  updatedAt: '2026-12-01T09:00:00Z',
};

describe('admin leaderboard', () => {
  beforeEach(() => {
    signIn('ORGANIZATION_ADMIN', ['results:read', 'results:publish']);
  });

  it('calculates, then publishes the reviewed version after confirmation', async () => {
    const user = userEvent.setup();
    vi.spyOn(leaderboardService, 'status').mockResolvedValue(STATUS);
    const calculate = vi.spyOn(leaderboardService, 'calculate').mockResolvedValue({
      rankingVersion: 3,
      processedStudents: 2500,
      status: 'COMPLETED',
    });
    const publish = vi.spyOn(leaderboardService, 'publish').mockResolvedValue({
      ...STATUS,
      published: STATUS.latest,
    });
    await open(LEADERBOARD_PATHS.management(EXAM));

    await user.click(await screen.findByRole('button', { name: 'Calculate rankings' }));
    await waitFor(() => {
      expect(calculate).toHaveBeenCalledWith(EXAM);
    });

    await user.click(screen.getByRole('button', { name: 'Publish leaderboard' }));
    const dialog = await screen.findByRole('dialog');
    expect(publish).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Publish leaderboard' }));
    await waitFor(() => {
      expect(publish).toHaveBeenCalledWith(EXAM, 3);
    });
  });

  it('blocks duplicate priorities and saves valid rules with the edited version', async () => {
    const user = userEvent.setup();
    vi.spyOn(leaderboardService, 'rules').mockResolvedValue(RULES);
    const save = vi
      .spyOn(leaderboardService, 'saveRules')
      .mockResolvedValue({ ...RULES, ruleVersion: 2 });
    await open(LEADERBOARD_PATHS.rules(EXAM));

    const priorities = await screen.findAllByLabelText(/^Priority/);
    await user.clear(priorities[1] as HTMLElement);
    await user.type(priorities[1] as HTMLElement, '1');
    await user.click(screen.getByRole('button', { name: 'Save rules' }));
    expect((await screen.findAllByText('Each rule needs a different priority.')).length).toBe(2);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.clear(priorities[1] as HTMLElement);
    await user.type(priorities[1] as HTMLElement, '2');
    await user.click(screen.getByRole('button', { name: 'Save rules' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save rules' }));
    await waitFor(() => {
      expect(save).toHaveBeenCalledWith(EXAM, 1, RULES.rules);
    });
  });
});
