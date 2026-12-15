import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import {
  parseQuestionPage,
  questionBankService,
  questionListParams,
} from '@/services/question-bank/question-bank-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { notificationDismissed, notificationsSlice } from '@/store/slices/notifications-slice';
import {
  type QuestionBankOptions,
  type QuestionBankPage,
  type QuestionSummary,
  type ReviewOutcome,
} from '@/types/question-bank';

import { checkReason, DEFAULT_QUERY, describeOutcome, readQuery, writeQuery } from './list-model';

const LIST = '/app/question-bank';
const CATEGORY = '11111111-1111-4111-8111-111111111111';
const LEVEL = '22222222-2222-4222-8222-222222222222';
const IMPORT = '33333333-3333-4333-8333-333333333333';
const Q1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const Q2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const question = (overrides: Partial<QuestionSummary> = {}): QuestionSummary => ({
  id: Q1,
  stemPreview: 'What is 7 × 8?',
  type: 'NUMERIC',
  category: { id: CATEGORY, name: 'Junior' },
  examLevel: null,
  difficulty: 'EASY',
  topic: 'Multiplication',
  marks: 1,
  reviewStatus: 'PENDING_REVIEW',
  isActive: true,
  importId: IMPORT,
  similarity: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...overrides,
});

const page = (items: QuestionSummary[]): QuestionBankPage => ({
  items,
  page: { page: 1, pageSize: 20, totalItems: items.length, totalPages: 1 },
});

const OPTIONS: QuestionBankOptions = {
  categories: [{ id: CATEGORY, name: 'Junior', code: 'JR', isActive: true }],
  examLevels: [{ id: LEVEL, name: 'Level 1', code: 'L1', isActive: true }],
  topics: ['Multiplication'],
  reviewStatuses: ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED'],
  difficulties: ['EASY', 'MEDIUM', 'HARD'],
  statusCounts: { DRAFT: 0, PENDING_REVIEW: 2, APPROVED: 0, REJECTED: 0 },
};

const outcome = (decision: 'APPROVE' | 'REJECT', ids: string[]): ReviewOutcome => ({
  decision,
  updatedCount: ids.length,
  skippedCount: 0,
  results: ids.map((questionId) => ({
    questionId,
    outcome: 'UPDATED',
    reviewStatus: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
    skipReason: null,
    message: null,
  })),
});

const signIn = (permissions = ['questions:read', 'questions:manage', 'questions:review']) =>
  store.dispatch(
    sessionEstablished({
      id: 'u1',
      displayName: 'Organization Admin',
      roles: ['ORGANIZATION_ADMIN'],
      permissions,
      dashboard: 'ORGANIZATION_ADMIN',
    }),
  );

async function renderAt(url: string) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const lastQuery = () => listSpy.mock.lastCall?.[0];

let listSpy: MockInstance<typeof questionBankService.fetchQuestions>;
let reviewSpy: MockInstance<typeof questionBankService.review>;

beforeEach(() => {
  queryClient.clear();
  signIn();
  vi.spyOn(questionBankService, 'fetchOptions').mockResolvedValue(OPTIONS);
  listSpy = vi
    .spyOn(questionBankService, 'fetchQuestions')
    .mockResolvedValue(
      page([question(), question({ id: Q2, stemPreview: 'Capital of France?', topic: null })]),
    );
  reviewSpy = vi
    .spyOn(questionBankService, 'review')
    .mockImplementation((request) =>
      Promise.resolve(outcome(request.decision, [...request.questionIds])),
    );
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const toast of notificationsSlice.selectSlice(store.getState()).items) {
    store.dispatch(notificationDismissed(toast.id));
  }
  store.dispatch(sessionCleared());
});

describe('question bank list model', () => {
  it('defaults to the review queue and keeps only valid filters', () => {
    expect(readQuery(new URLSearchParams())).toEqual(DEFAULT_QUERY);
    const query = readQuery(
      new URLSearchParams({
        reviewStatus: 'BOGUS',
        categoryId: 'not-a-uuid',
        difficulty: 'IMPOSSIBLE',
        importId: IMPORT,
        page: '-2',
        pageSize: '7',
      }),
    );
    expect(query).toEqual({ ...DEFAULT_QUERY, importId: IMPORT });
    expect(readQuery(new URLSearchParams({ reviewStatus: 'ALL' })).reviewStatus).toBeNull();
  });

  it('writes only what differs from the default, and reads it back', () => {
    expect(writeQuery(DEFAULT_QUERY).toString()).toBe('');
    const query = {
      ...DEFAULT_QUERY,
      reviewStatus: null,
      categoryId: CATEGORY,
      difficulty: 'HARD' as const,
      topic: 'Algebra',
      page: 3,
    };
    const params = writeQuery(query);
    expect(params.get('reviewStatus')).toBe('ALL');
    expect(readQuery(params)).toEqual(query);
  });

  it('sends a level as "usable at" only when no exact level is chosen', () => {
    const both = { ...DEFAULT_QUERY, examLevelId: LEVEL, usableAtLevelId: LEVEL };
    expect(questionListParams(both)).not.toHaveProperty('usableAtLevelId');
    expect(questionListParams({ ...DEFAULT_QUERY, usableAtLevelId: LEVEL })).toMatchObject({
      usableAtLevelId: LEVEL,
      reviewStatus: 'PENDING_REVIEW',
    });
  });

  it('requires a bounded reason to reject', () => {
    expect(checkReason('   ', 10)).toMatch(/Give a reason/);
    expect(checkReason('x'.repeat(11), 10)).toMatch(/under 10 characters/);
    expect(checkReason(' Wrong answer ', 20)).toBeNull();
  });

  it('describes skipped questions with the backend reason', () => {
    expect(describeOutcome(outcome('APPROVE', [Q1, Q2]))).toBe('2 questions approved.');
    expect(
      describeOutcome({
        decision: 'APPROVE',
        updatedCount: 1,
        skippedCount: 1,
        results: [
          { outcome: 'UPDATED', message: null },
          { outcome: 'SKIPPED', message: 'Already approved.' },
        ],
      }),
    ).toBe('1 approved, 1 skipped. Already approved.');
  });

  it('refuses a list without pagination', () => {
    expect(() => parseQuestionPage({ data: [] })).toThrow(ApiError);
  });
});

describe('question bank list', () => {
  it('opens on the pending review queue', async () => {
    await renderAt(LIST);
    expect(await screen.findByRole('link', { name: 'What is 7 × 8?' })).toBeInTheDocument();
    expect(lastQuery()).toMatchObject({ reviewStatus: 'PENDING_REVIEW', page: 1 });
  });

  it('reads filters from the URL and writes changes back to it', async () => {
    await renderAt(`${LIST}?importId=${IMPORT}&difficulty=EASY`);
    await screen.findByRole('link', { name: 'What is 7 × 8?' });
    expect(lastQuery()).toMatchObject({ importId: IMPORT, difficulty: 'EASY' });
    expect(screen.getByText('Showing one import')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: /^Review status/ }));
    await user.click(await screen.findByRole('option', { name: /^Approved/ }));
    await waitFor(() => {
      expect(router.state.location.search).toContain('reviewStatus=APPROVED');
    });
    expect(lastQuery()).toMatchObject({ reviewStatus: 'APPROVED', importId: IMPORT });

    await user.click(button('Show all questions'));
    await waitFor(() => {
      expect(router.state.location.search).not.toContain('importId');
    });
    expect(lastQuery()).toMatchObject({ importId: null });
  });

  it('approves the selected questions in one request', async () => {
    await renderAt(LIST);
    await screen.findByRole('link', { name: 'What is 7 × 8?' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: 'Select What is 7 × 8?' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Capital of France?' }));
    await user.click(button('Approve selected'));

    await waitFor(() => {
      expect(reviewSpy).toHaveBeenCalledTimes(1);
    });
    expect(reviewSpy.mock.calls[0]?.[0]).toEqual({
      questionIds: [Q1, Q2],
      decision: 'APPROVE',
      reason: undefined,
    });
    expect(await screen.findByText('2 questions approved.')).toBeInTheDocument();
  });

  it('will not reject without a reason', async () => {
    await renderAt(LIST);
    await screen.findByRole('link', { name: 'What is 7 × 8?' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: 'Select What is 7 × 8?' }));
    await user.click(button('Reject selected'));

    const dialog = within(await screen.findByRole('dialog', { name: 'Reject this question?' }));
    await user.click(dialog.getByRole('button', { name: 'Reject' }));
    expect(dialog.getByText(/Give a reason for rejecting/)).toBeInTheDocument();
    expect(reviewSpy).not.toHaveBeenCalled();

    await user.type(dialog.getByRole('textbox', { name: /^Reason/ }), '  The answer is 56.  ');
    await user.click(dialog.getByRole('button', { name: 'Reject' }));
    await waitFor(() => {
      expect(reviewSpy).toHaveBeenCalledWith({
        questionIds: [Q1],
        decision: 'REJECT',
        reason: 'The answer is 56.',
      });
    });
  });

  it('offers no selection to users who may not review', async () => {
    signIn(['questions:read', 'questions:manage']);
    await renderAt(LIST);
    await screen.findByRole('link', { name: 'What is 7 × 8?' });
    expect(screen.queryByRole('checkbox', { name: /^Select / })).not.toBeInTheDocument();
  });
});
