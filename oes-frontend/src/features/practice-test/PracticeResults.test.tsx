import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { practiceTestService } from '@/services/practice-test/practice-test-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type SessionUser } from '@/types/auth';
import { type PracticeResult, type PracticeReview, type ReviewItem } from '@/types/practice-test';

import {
  formatMarks,
  formatMinSec,
  formatPercent,
  notSubmittedText,
  questionIndexFrom,
  REVIEW_STATE_TEXT,
} from './practice-model';

const STUDENT: SessionUser = {
  id: 'student-1',
  displayName: 'Kavya Rao',
  roles: ['STUDENT'],
  permissions: ['attempts:take', 'attempts:read', 'results:read', 'student-dashboard:view'],
  dashboard: 'STUDENT',
};

const RESULT: PracticeResult = {
  attemptId: 'att-1',
  categoryName: 'Junior',
  totalQuestions: 30,
  answeredCount: 27,
  skippedCount: 2,
  unansweredCount: 3,
  correctCount: 22,
  incorrectCount: 5,
  score: 22,
  totalMarks: 30,
  scorePercentage: 73.33,
  timeTakenSeconds: 1200,
  durationSeconds: 1800,
  completedAt: '2026-10-29T14:45:00+05:30',
  submittedAt: '2026-10-29T14:45:00+05:30',
  autoSubmitted: false,
  sectionPerformance: [],
};

const item = (overrides: Partial<ReviewItem>): ReviewItem => ({
  order: 1,
  questionNumber: 1,
  questionId: 'q1',
  type: 'SINGLE_CHOICE',
  text: 'What is 12 + 8?',
  options: [
    { optionId: 'a', text: '18', isCorrect: false },
    { optionId: 'b', text: '20', isCorrect: true },
  ],
  selectedOptionId: 'b',
  answerText: null,
  selectedAnswer: '20',
  correctOptionId: 'b',
  correctAnswer: null,
  outcome: 'CORRECT',
  isAnswered: true,
  isCorrect: true,
  marksAwarded: 1,
  maxMarks: 1,
  explanation: 'Adding 12 and 8 gives 20.',
  studyMaterials: [],
  ...overrides,
});

const REVIEW: PracticeReview = {
  attemptId: 'att-1',
  categoryName: 'Junior',
  submittedAt: '2026-10-29T14:45:00+05:30',
  totalQuestions: 3,
  score: 1,
  totalMarks: 3,
  scorePercentage: 33.33,
  items: [
    item({}),
    item({
      order: 2,
      questionNumber: 2,
      questionId: 'q2',
      text: 'What is 9 x 7?',
      options: [
        { optionId: 'c', text: '56', isCorrect: false },
        { optionId: 'd', text: '63', isCorrect: true },
      ],
      selectedOptionId: 'c',
      selectedAnswer: '56',
      correctOptionId: 'd',
      outcome: 'INCORRECT',
      isCorrect: false,
      marksAwarded: 0,
      explanation: 'Multiplying 9 by 7 gives 63.',
    }),
    item({
      order: 3,
      questionNumber: 3,
      questionId: 'q3',
      type: 'NUMERIC',
      text: 'What is 7 - 10?',
      options: [],
      selectedOptionId: null,
      selectedAnswer: null,
      correctOptionId: null,
      correctAnswer: '-3',
      outcome: 'SKIPPED',
      isAnswered: false,
      isCorrect: null,
      marksAwarded: 0,
      explanation: null,
    }),
  ],
  studyMaterials: [
    {
      id: 'm1',
      title: 'Basic Addition',
      description: 'Practise adding small numbers.',
      materialType: 'LINK',
      url: 'https://example.org/addition',
    },
  ],
};

async function renderAt(url: string, heading: string) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('heading', { name: heading, level: 1 });
}

beforeEach(() => {
  queryClient.clear();
  store.dispatch(sessionEstablished(STUDENT));
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('result and review wording', () => {
  it('formats times, percentages and marks the way the scorecard shows them', () => {
    expect(formatMinSec(1200)).toBe('20 min 00 sec');
    expect(formatMinSec(65)).toBe('1 min 05 sec');
    expect(formatMinSec(-3)).toBe('0 min 00 sec');
    expect(formatPercent(73.33)).toBe('73.33%');
    expect(formatPercent(50)).toBe('50%');
    expect(formatPercent(66.6)).toBe('66.6%');
    expect(formatMarks(22)).toBe('22');
    expect(formatMarks(19.5)).toBe('19.5');
  });

  it('describes every state in words, and an unanswered question is the backend SKIPPED', () => {
    expect(REVIEW_STATE_TEXT.CORRECT.label).toBe('Answered correctly');
    expect(REVIEW_STATE_TEXT.INCORRECT.label).toBe('Answered incorrectly');
    expect(REVIEW_STATE_TEXT.SKIPPED.label).toBe('Unanswered');
    expect(notSubmittedText('result').message).toMatch(/after the practice test is submitted/);
    expect(notSubmittedText('review').message).toMatch(/after the practice test is submitted/);
  });

  it('opens question 1 for anything but a valid question number', () => {
    expect(questionIndexFrom('2', 3)).toBe(1);
    expect(questionIndexFrom('3', 3)).toBe(2);
    for (const value of [null, '', '0', '4', '-1', '1.5', 'x']) {
      expect(questionIndexFrom(value, 3)).toBe(0);
    }
  });
});

describe('practice scorecard', () => {
  it('shows the score, the answer summary and the time, all from the backend', async () => {
    const fetchResult = vi.spyOn(practiceTestService, 'fetchResult').mockResolvedValue(RESULT);
    const fetchReview = vi.spyOn(practiceTestService, 'fetchReview');
    await renderAt('/app/practice/att-1/result', 'Practice result');

    expect(await screen.findByText('73.33%')).toBeInTheDocument();
    expect(screen.getByText('22 of 30 marks')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Score: 73.33%' })).toHaveAttribute(
      'value',
      '73.33',
    );
    const stat = (label: string) =>
      screen.getByText(label, { selector: 'dt' }).closest('div') as HTMLElement;
    expect(within(stat('Total questions')).getByText('30')).toBeInTheDocument();
    expect(within(stat('Attempted')).getByText('27')).toBeInTheDocument();
    expect(within(stat('Correct')).getByText('22')).toBeInTheDocument();
    expect(within(stat('Incorrect')).getByText('5')).toBeInTheDocument();
    // Unanswered is the backend's figure; skipped is only a note on it.
    expect(within(stat('Unanswered')).getByText('3')).toBeInTheDocument();
    expect(within(stat('Unanswered')).getByText(/of which 2 skipped/)).toBeInTheDocument();
    expect(within(stat('Time taken')).getByText('20 min 00 sec')).toBeInTheDocument();
    expect(within(stat('Time taken')).getByText(/of 30 min 00 sec allowed/)).toBeInTheDocument();
    expect(screen.getByText('Junior')).toBeInTheDocument();
    expect(screen.queryByText('Section-wise performance')).toBeNull();
    // One request for the scorecard, and the answers are not requested until asked for.
    expect(fetchResult).toHaveBeenCalledTimes(1);
    expect(fetchReview).not.toHaveBeenCalled();
  });

  it('shows section-wise performance only when sections are returned', async () => {
    vi.spyOn(practiceTestService, 'fetchResult').mockResolvedValue({
      ...RESULT,
      sectionPerformance: [
        {
          sectionId: 'sec-1',
          sectionName: 'Mathematics',
          totalQuestions: 15,
          correctCount: 12,
          incorrectCount: 2,
          unansweredCount: 1,
          totalMarks: 15,
          score: 12,
          percentage: 80,
        },
      ],
    });
    await renderAt('/app/practice/att-1/result', 'Practice result');
    const table = await screen.findByRole('table', { name: 'Performance in each section' });
    const row = within(table).getByRole('row', { name: /Mathematics/ });
    expect(within(row).getByText('12 of 15')).toBeInTheDocument();
    expect(within(row).getByText('80%')).toBeInTheDocument();
  });

  it('opens the answer review, and offers previous results and the dashboard', async () => {
    vi.spyOn(practiceTestService, 'fetchResult').mockResolvedValue(RESULT);
    const user = userEvent.setup();
    await renderAt('/app/practice/att-1/result', 'Practice result');
    expect(await screen.findByRole('link', { name: /Practice history/ })).toHaveAttribute(
      'href',
      '/app/student/results',
    );
    expect(screen.getByRole('link', { name: 'Back to dashboard' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Review answers' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/practice/att-1/review');
    });
  });

  it('says so when the test was submitted automatically', async () => {
    vi.spyOn(practiceTestService, 'fetchResult').mockResolvedValue({
      ...RESULT,
      autoSubmitted: true,
    });
    await renderAt('/app/practice/att-1/result', 'Practice result');
    expect(await screen.findByText('Submitted automatically')).toBeInTheDocument();
  });

  it('shows no score before submission and points back to the test', async () => {
    const fetchResult = vi
      .spyOn(practiceTestService, 'fetchResult')
      .mockRejectedValue(new ApiError('conflict', { status: 409 }));
    await renderAt('/app/practice/att-1/result', 'Practice result');
    expect(await screen.findByText('The result is not available yet')).toBeInTheDocument();
    expect(screen.getByText(/after the practice test is submitted/)).toBeInTheDocument();
    expect(screen.queryByText(/marks/)).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('button', { name: /Try again/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Continue the practice test' })).toHaveAttribute(
      'href',
      '/app/practice/att-1',
    );
    expect(fetchResult).toHaveBeenCalledTimes(1);
  });

  it('explains a missing or forbidden attempt without a retry', async () => {
    vi.spyOn(practiceTestService, 'fetchResult').mockRejectedValue(
      new ApiError('notFound', { status: 404 }),
    );
    await renderAt('/app/practice/att-9/result', 'Practice result');
    expect(await screen.findByText('Result not found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Try again/ })).toBeNull();

    vi.restoreAllMocks();
    queryClient.clear();
    vi.spyOn(practiceTestService, 'fetchResult').mockRejectedValue(
      new ApiError('forbidden', { status: 403 }),
    );
    await act(() => router.navigate('/app/practice/att-8/result'));
    expect(await screen.findByText('Not available')).toBeInTheDocument();
    expect(screen.getByText(/do not have access to this result/)).toBeInTheDocument();
  });

  it('retries after a network failure and then shows the scorecard', async () => {
    const fetchResult = vi
      .spyOn(practiceTestService, 'fetchResult')
      .mockRejectedValueOnce(new ApiError('network'))
      .mockRejectedValueOnce(new ApiError('network'))
      .mockRejectedValueOnce(new ApiError('network'))
      .mockResolvedValue(RESULT);
    const user = userEvent.setup();
    await renderAt('/app/practice/att-1/result', 'Practice result');
    const retry = await screen.findByRole('button', { name: /Try again/ }, { timeout: 10_000 });
    await user.click(retry);
    expect(await screen.findByText('73.33%')).toBeInTheDocument();
    expect(fetchResult).toHaveBeenCalledTimes(4);
  }, 20_000);

  it('never shows another attempt’s result as this one', async () => {
    vi.spyOn(practiceTestService, 'fetchResult').mockResolvedValue({
      ...RESULT,
      attemptId: 'someone-else',
    });
    await renderAt('/app/practice/att-1/result', 'Practice result');
    expect(await screen.findByLabelText('Loading your result')).toBeInTheDocument();
    expect(screen.queryByText('73.33%')).toBeNull();
  });

  it('keeps a visitor on the public site, with no student-only links', async () => {
    store.dispatch(sessionCleared());
    vi.spyOn(practiceTestService, 'fetchResult').mockResolvedValue({
      ...RESULT,
      attemptId: 'att-v',
    });
    await renderAt('/practice-test/att-v/result', 'Practice result');
    expect(await screen.findByText('73.33%')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Practice history/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Back to dashboard' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Create a student account' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review answers' })).toBeInTheDocument();
  });
});

describe('practice answer review', () => {
  it('lists every question with its state in words, and starts at question 1', async () => {
    vi.spyOn(practiceTestService, 'fetchReview').mockResolvedValue(REVIEW);
    await renderAt('/app/practice/att-1/review', 'Review answers');

    const nav = await screen.findByRole('navigation', { name: 'Question navigation' });
    expect(
      within(nav).getByRole('button', { name: /Question 1: Answered correctly/ }),
    ).toHaveAttribute('aria-current', 'true');
    expect(
      within(nav).getByRole('button', { name: /Question 2: Answered incorrectly/ }),
    ).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: /Question 3: Unanswered/ })).toBeInTheDocument();
    const legend = within(nav).getByRole('list', { name: 'Legend' });
    expect(within(legend).getByText(/Answered correctly/)).toBeInTheDocument();
    expect(within(legend).getByText(/Answered incorrectly/)).toBeInTheDocument();
    expect(within(legend).getByText(/Unanswered/)).toBeInTheDocument();

    // The summary and the first question.
    expect(screen.getByText('1 of 3 marks (33.33%)')).toBeInTheDocument();
    const question = screen.getByRole('article', { name: 'Question 1' });
    expect(within(question).getByText(/What is 12 \+ 8\?/)).toBeInTheDocument();
    expect(within(question).getByText('Marks:', { exact: false }).parentElement).toHaveTextContent(
      'Marks: 1 of 1',
    );
    expect(within(question).getByText('Adding 12 and 8 gives 20.')).toBeInTheDocument();
    expect(within(question).getAllByText('Your answer')).toHaveLength(1);
    expect(within(question).getAllByText('Correct answer')).toHaveLength(1);
  });

  it('moves between questions with the numbers and the buttons, and keeps the place in the URL', async () => {
    vi.spyOn(practiceTestService, 'fetchReview').mockResolvedValue(REVIEW);
    const user = userEvent.setup();
    await renderAt('/app/practice/att-1/review', 'Review answers');

    expect(await screen.findByRole('button', { name: 'Previous question' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /Question 2: Answered incorrectly/ }));
    expect(router.state.location.search).toBe('?q=2');
    const second = screen.getByRole('article', { name: 'Question 2' });
    expect(within(second).getByText('Answered incorrectly')).toBeInTheDocument();
    expect(within(second).getByText('Marks:', { exact: false }).parentElement).toHaveTextContent(
      'Marks: 0 of 1',
    );
    // The wrong choice and the right one are both labelled in words.
    const options = within(second).getByRole('list', { name: 'Options' });
    expect(
      within(within(options).getByText('56').closest('li') as HTMLElement).getByText('Your answer'),
    ).toBeInTheDocument();
    expect(
      within(within(options).getByText('63').closest('li') as HTMLElement).getByText(
        'Correct answer',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Question 2 of 3')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next question' }));
    expect(router.state.location.search).toBe('?q=3');
    expect(screen.getByRole('button', { name: 'Next question' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Previous question' }));
    expect(router.state.location.search).toBe('?q=2');
  });

  it('opens the question named in the URL and tolerates a bad one', async () => {
    vi.spyOn(practiceTestService, 'fetchReview').mockResolvedValue(REVIEW);
    await renderAt('/app/practice/att-1/review?q=3', 'Review answers');
    const third = await screen.findByRole('article', { name: 'Question 3' });
    expect(within(third).getByText('You did not answer this question.')).toBeInTheDocument();
    expect(within(third).getByText('Unanswered')).toBeInTheDocument();
    expect(within(third).getByText('No answer')).toBeInTheDocument();
    expect(within(third).getByText('-3')).toBeInTheDocument();
    // A missing explanation does not break the page.
    expect(
      within(third).getByText('No explanation is available for this question.'),
    ).toBeInTheDocument();

    await act(() => router.navigate('/app/practice/att-1/review?q=99'));
    expect(await screen.findByRole('article', { name: 'Question 1' })).toBeInTheDocument();
  });

  it('shows study materials once, linking only safe https addresses', async () => {
    vi.spyOn(practiceTestService, 'fetchReview').mockResolvedValue({
      ...REVIEW,
      studyMaterials: [
        ...REVIEW.studyMaterials,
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
        {
          id: 'm4',
          title: 'Relative',
          description: null,
          materialType: 'LINK',
          url: '/study-materials/a',
        },
      ],
    });
    await renderAt('/app/practice/att-1/review', 'Review answers');
    const section = await screen.findByRole('region', { name: 'Related study materials' });
    const safe = within(section).getByRole('link', { name: /View study material/ });
    expect(safe).toHaveAttribute('href', 'https://example.org/addition');
    expect(safe).toHaveAttribute('target', '_blank');
    expect(safe).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(section).getByText('Practise adding small numbers.')).toBeInTheDocument();
    // The three unsafe ones are listed without a link.
    expect(within(section).getAllByRole('link')).toHaveLength(1);
    expect(within(section).getAllByText('This material has no safe link to open.')).toHaveLength(3);
    expect(screen.getAllByRole('region', { name: 'Related study materials' })).toHaveLength(1);
  });

  it('says so when there are no related study materials', async () => {
    vi.spyOn(practiceTestService, 'fetchReview').mockResolvedValue({
      ...REVIEW,
      studyMaterials: [],
    });
    await renderAt('/app/practice/att-1/review', 'Review answers');
    expect(await screen.findByText('No related study materials available.')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Question 1' })).toBeInTheDocument();
  });

  it('shows no answers before submission', async () => {
    const fetchReview = vi
      .spyOn(practiceTestService, 'fetchReview')
      .mockRejectedValue(new ApiError('conflict', { status: 409 }));
    await renderAt('/app/practice/att-1/review', 'Review answers');
    expect(await screen.findByText('The review is not available yet')).toBeInTheDocument();
    expect(
      screen.getByText(/review your answers after the practice test is submitted/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Question navigation' })).toBeNull();
    expect(screen.queryByText('Correct answer')).toBeNull();
    expect(fetchReview).toHaveBeenCalledTimes(1);
  });

  it('links back to the scorecard, previous results and the dashboard', async () => {
    vi.spyOn(practiceTestService, 'fetchReview').mockResolvedValue(REVIEW);
    await renderAt('/app/practice/att-1/review', 'Review answers');
    expect(await screen.findByRole('link', { name: /Back to scorecard/ })).toHaveAttribute(
      'href',
      '/app/practice/att-1/result',
    );
    expect(screen.getByRole('link', { name: /Practice history/ })).toHaveAttribute(
      'href',
      '/app/student/results',
    );
    expect(screen.getByRole('link', { name: 'Back to dashboard' })).toBeInTheDocument();
  });

  it('works for a visitor on the public site, without student-only links', async () => {
    store.dispatch(sessionCleared());
    vi.spyOn(practiceTestService, 'fetchReview').mockResolvedValue({
      ...REVIEW,
      attemptId: 'att-v',
    });
    await renderAt('/practice-test/att-v/review', 'Review answers');
    expect(await screen.findByRole('link', { name: /Back to scorecard/ })).toHaveAttribute(
      'href',
      '/practice-test/att-v/result',
    );
    expect(screen.queryByRole('link', { name: /Practice history/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Back to dashboard' })).toBeNull();
  });
});
