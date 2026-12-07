import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import {
  type AnswerResult,
  type PracticeAttempt,
  type PracticeInfo,
  type PracticeQuestion,
  type PracticeResult,
  type PracticeReview,
} from '@/types/practice-test';

import { QuestionRunner } from './components/QuestionRunner';
import {
  blockedMessage,
  formatClock,
  formatDuration,
  limitReachedMessage,
  numericAnswerError,
  startFailureText,
} from './practice-model';

const STUDENT: SessionUser = {
  id: 'student-1',
  displayName: 'Kavya Rao',
  roles: ['STUDENT'],
  permissions: ['attempts:take', 'student-dashboard:view'],
  dashboard: 'STUDENT',
};

const INFO: PracticeInfo = {
  testType: 'PRACTICE',
  categoryId: 'cat-1',
  categoryName: 'Junior',
  audience: 'STUDENT',
  totalQuestions: 30,
  durationSeconds: 450,
  timePerQuestionSeconds: 15,
  proctoringEnabled: false,
  canStart: true,
  startBlockedReason: null,
  defaultDailyLimit: 10,
  dailyLimit: 5,
  attemptsUsedToday: 2,
  remainingAttempts: 3,
  limitReached: false,
  resetAt: '2026-10-30T00:00:00+05:30',
  timeZone: 'Asia/Kolkata',
  activeAttemptId: null,
};

const QUESTIONS: PracticeQuestion[] = [
  {
    questionId: 'q1',
    order: 1,
    type: 'SINGLE_CHOICE',
    text: 'What is 2 + 2?',
    options: [
      { optionId: 'a', text: '3' },
      { optionId: 'b', text: '4' },
    ],
  },
  { questionId: 'q2', order: 2, type: 'NUMERIC', text: 'What is 7 - 10?', options: [] },
];

const ATTEMPT: PracticeAttempt = {
  attemptId: 'att-1',
  status: 'CREATED',
  categoryId: 'cat-1',
  totalQuestions: 2,
  durationSeconds: 30,
  timePerQuestionSeconds: 15,
  currentQuestionIndex: 0,
  remainingSeconds: 30,
  beganAt: null,
  answers: [],
  questions: QUESTIONS,
};

const RESULT: PracticeResult = {
  attemptId: 'att-1',
  totalQuestions: 2,
  answeredCount: 1,
  skippedCount: 1,
  unansweredCount: 0,
  correctCount: 1,
  incorrectCount: 0,
  scorePercentage: 50,
  timeTakenSeconds: 20,
  completedAt: '2026-10-29T10:05:00Z',
  autoSubmitted: false,
};

const REVIEW: PracticeReview = {
  attemptId: 'att-1',
  items: [
    {
      order: 1,
      questionId: 'q1',
      type: 'SINGLE_CHOICE',
      text: 'What is 2 + 2?',
      options: [
        { optionId: 'a', text: '3', isCorrect: false },
        { optionId: 'b', text: '4', isCorrect: true },
      ],
      selectedOptionId: 'b',
      answerText: null,
      correctAnswer: null,
      outcome: 'CORRECT',
      explanation: 'Two and two make four.',
    },
    {
      order: 2,
      questionId: 'q2',
      type: 'NUMERIC',
      text: 'What is 7 - 10?',
      options: [],
      selectedOptionId: null,
      answerText: null,
      correctAnswer: '-3',
      outcome: 'SKIPPED',
      explanation: null,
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
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  store.dispatch(sessionCleared());
});

describe('practice wording and checks', () => {
  it('formats clocks and durations', () => {
    expect(formatClock(450)).toBe('07:30');
    expect(formatClock(-4)).toBe('00:00');
    expect(formatDuration(450)).toBe('7 minutes 30 seconds');
    expect(formatDuration(60)).toBe('1 minute');
    expect(formatDuration(15)).toBe('15 seconds');
  });

  it('explains why Start is unavailable, using the numbers the API sent', () => {
    expect(blockedMessage(INFO)).toBeNull();
    expect(
      blockedMessage({ ...INFO, canStart: false, startBlockedReason: 'SIGN_IN_REQUIRED' }),
    ).toMatch(/Sign in/);
    expect(
      blockedMessage({ ...INFO, canStart: false, startBlockedReason: 'STUDENT_ACCOUNT_REQUIRED' }),
    ).toMatch(/student accounts/);
    expect(blockedMessage({ ...INFO, canStart: false, startBlockedReason: 'OTHER' })).toMatch(
      /cannot be started right now/,
    );
    expect(blockedMessage({ ...INFO, canStart: false, startBlockedReason: 'NO_CATEGORY' })).toMatch(
      /category has not been assigned/,
    );
    expect(
      blockedMessage({ ...INFO, canStart: false, startBlockedReason: 'NOT_ENOUGH_QUESTIONS' }),
    ).toMatch(/not enough practice questions/);
    const limit = blockedMessage({
      ...INFO,
      canStart: false,
      startBlockedReason: 'DAILY_LIMIT_REACHED',
    });
    expect(limit).toMatch(/all 5 practice tests/);
    expect(limit).toMatch(/resets on/);
    expect(limitReachedMessage({ dailyLimit: null, resetAt: null, timeZone: 'UTC' })).toBe(
      'You have used all the practice tests available today.',
    );
  });

  it('maps a failed start to a message, reading the reset time from the 429 details', () => {
    const limit = new ApiError('rateLimited', {
      status: 429,
      code: 'DAILY_PRACTICE_LIMIT_REACHED',
      fieldErrors: [{ field: 'resetAt', issue: '2026-10-30T00:00:00+05:30' }],
    });
    const text = startFailureText(limit, 'Asia/Kolkata');
    expect(text.title).toBe('Daily practice limit reached');
    expect(text.message).toMatch(/resets on/);
    expect(startFailureText(new ApiError('validation', { status: 422 }), 'UTC').title).toBe(
      'Not enough questions',
    );
    expect(startFailureText(new ApiError('forbidden', { status: 403 }), 'UTC').title).toBe(
      'Not available',
    );
    expect(startFailureText(new ApiError('network'), 'UTC').message).toMatch(/Unable to reach/);
  });

  it('accepts integers, decimals and fractions as numeric answers', () => {
    for (const value of ['12', '-7', '0.25', '1/2', ' 3 ']) {
      expect(numericAnswerError(value)).toBeUndefined();
    }
    for (const value of ['', 'abc', '1/', '1.2.3', '1e5']) {
      expect(numericAnswerError(value)).toBeDefined();
    }
  });
});

describe('Practice Test page', () => {
  it('asks a visitor to sign in and shows no limit', async () => {
    vi.spyOn(practiceTestService, 'fetchInfo').mockResolvedValue({
      ...INFO,
      audience: 'VISITOR',
      canStart: false,
      startBlockedReason: 'SIGN_IN_REQUIRED',
      defaultDailyLimit: null,
      dailyLimit: null,
      attemptsUsedToday: null,
      remainingAttempts: null,
      limitReached: null,
      resetAt: null,
    });
    await renderAt('/practice-test', 'Practice test');
    expect(await screen.findByRole('button', { name: 'Sign in to start' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Start Practice Test' })).toBeNull();
    expect(screen.queryByText("Today's practice allowance")).toBeNull();
    expect(screen.getByText('7 minutes 30 seconds')).toBeInTheDocument();
  });

  it('shows a student their allowance from the API and starts a test', async () => {
    store.dispatch(sessionEstablished(STUDENT));
    vi.spyOn(practiceTestService, 'fetchInfo').mockResolvedValue(INFO);
    const create = vi.spyOn(practiceTestService, 'createAttempt').mockResolvedValue({
      attemptId: 'att-1',
      status: 'CREATED',
      categoryId: 'cat-1',
      totalQuestions: 2,
      durationSeconds: 30,
      timePerQuestionSeconds: 15,
      proctoringEnabled: false,
      dailyLimit: 5,
      attemptsUsedToday: 3,
      remainingAttempts: 2,
      resumed: false,
    });
    let begun = false;
    vi.spyOn(practiceTestService, 'fetchAttempt').mockImplementation(() =>
      Promise.resolve(begun ? { ...ATTEMPT, status: 'IN_PROGRESS' as const } : ATTEMPT),
    );
    const begin = vi.spyOn(practiceTestService, 'begin').mockImplementation(() => {
      begun = true;
      return Promise.resolve({
        attemptId: 'att-1',
        status: 'IN_PROGRESS',
        currentQuestionIndex: 0,
        remainingSeconds: 30,
      });
    });
    const user = userEvent.setup();

    await renderAt('/app/practice', 'Practice test');
    expect(await screen.findByText('Daily limit')).toBeInTheDocument();
    expect(screen.getByText('3 left')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start Practice Test' }));
    expect(create).toHaveBeenCalledWith('cat-1');

    expect(
      await screen.findByRole('heading', { name: 'Practice test instructions', level: 1 }),
    ).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Begin Paper' }));
    expect(begin).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Question 1 of 2')).toBeInTheDocument();
    expect(screen.getByText('What is 2 + 2?')).toBeInTheDocument();
  });

  it('disables Start and explains when the daily limit is reached', async () => {
    store.dispatch(sessionEstablished(STUDENT));
    vi.spyOn(practiceTestService, 'fetchInfo').mockResolvedValue({
      ...INFO,
      canStart: false,
      startBlockedReason: 'DAILY_LIMIT_REACHED',
      attemptsUsedToday: 5,
      remainingAttempts: 0,
      limitReached: true,
    });
    await renderAt('/app/practice', 'Practice test');
    expect(await screen.findByRole('button', { name: 'Start Practice Test' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(/all 5 practice tests/);
    expect(screen.getByRole('alert')).toHaveTextContent(/resets on/);
    expect(screen.getByText('0 left')).toBeInTheDocument();
  });

  it('offers to resume an unfinished attempt instead of creating another', async () => {
    store.dispatch(sessionEstablished(STUDENT));
    vi.spyOn(practiceTestService, 'fetchInfo').mockResolvedValue({
      ...INFO,
      activeAttemptId: 'att-1',
    });
    const create = vi.spyOn(practiceTestService, 'createAttempt');
    vi.spyOn(practiceTestService, 'fetchAttempt').mockResolvedValue({
      ...ATTEMPT,
      status: 'IN_PROGRESS',
    });
    const user = userEvent.setup();
    await renderAt('/app/practice', 'Practice test');
    await user.click(await screen.findByRole('button', { name: 'Resume practice test' }));
    expect(await screen.findByText('Question 1 of 2')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('handles the limit being reached at start by refreshing the allowance', async () => {
    store.dispatch(sessionEstablished(STUDENT));
    const info = vi.spyOn(practiceTestService, 'fetchInfo').mockResolvedValue(INFO);
    vi.spyOn(practiceTestService, 'createAttempt').mockRejectedValue(
      new ApiError('rateLimited', {
        status: 429,
        code: 'DAILY_PRACTICE_LIMIT_REACHED',
        fieldErrors: [{ field: 'resetAt', issue: '2026-10-30T00:00:00+05:30' }],
      }),
    );
    const user = userEvent.setup();
    await renderAt('/app/practice', 'Practice test');
    await user.click(await screen.findByRole('button', { name: 'Start Practice Test' }));
    expect(await screen.findByText('Daily practice limit reached')).toBeInTheDocument();
    await waitFor(() => {
      expect(info.mock.calls.length).toBeGreaterThan(1);
    });
  });

  it('shows a clear message when there are not enough questions', async () => {
    store.dispatch(sessionEstablished(STUDENT));
    vi.spyOn(practiceTestService, 'fetchInfo').mockResolvedValue(INFO);
    vi.spyOn(practiceTestService, 'createAttempt').mockRejectedValue(
      new ApiError('validation', { status: 422, code: 'INSUFFICIENT_QUESTIONS' }),
    );
    const user = userEvent.setup();
    await renderAt('/app/practice', 'Practice test');
    await user.click(await screen.findByRole('button', { name: 'Start Practice Test' }));
    expect(await screen.findByText('Not enough questions')).toBeInTheDocument();
  });

  it('shows an error state when the information cannot be loaded', async () => {
    vi.spyOn(practiceTestService, 'fetchInfo').mockRejectedValue(
      new ApiError('forbidden', { status: 403 }),
    );
    await renderAt('/practice-test', 'Practice test');
    expect(await screen.findByText('Not available')).toBeInTheDocument();
    expect(screen.getByText(/do not have access to this practice test/)).toBeInTheDocument();
  });
});

describe('result and review', () => {
  it('shows the scorecard first and asks for the review only on request', async () => {
    store.dispatch(sessionEstablished(STUDENT));
    vi.spyOn(practiceTestService, 'fetchResult').mockResolvedValue(RESULT);
    const review = vi.spyOn(practiceTestService, 'fetchReview').mockResolvedValue(REVIEW);
    const user = userEvent.setup();

    await renderAt('/app/practice/att-1/result', 'Practice result');
    expect(await screen.findByText('50%')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 correct')).toBeInTheDocument();
    expect(review).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Review answers' }));
    const list = await screen.findByRole('list', { name: 'Answer review' });
    expect(review).toHaveBeenCalledTimes(1);
    expect(within(list).getByText('Two and two make four.')).toBeInTheDocument();
    expect(within(list).getAllByText('Correct answer').length).toBeGreaterThan(0);
    expect(within(list).getByText('-3')).toBeInTheDocument();
    expect(within(list).getByText('Skipped')).toBeInTheDocument();
  });

  it('says so when the test was submitted automatically', async () => {
    store.dispatch(sessionEstablished(STUDENT));
    vi.spyOn(practiceTestService, 'fetchResult').mockResolvedValue({
      ...RESULT,
      autoSubmitted: true,
    });
    await renderAt('/app/practice/att-1/result', 'Practice result');
    expect(await screen.findByText('Submitted automatically')).toBeInTheDocument();
  });

  it('sends the student back into a test that is not finished', async () => {
    store.dispatch(sessionEstablished(STUDENT));
    vi.spyOn(practiceTestService, 'fetchResult').mockRejectedValue(
      new ApiError('conflict', { status: 409 }),
    );
    vi.spyOn(practiceTestService, 'fetchAttempt').mockResolvedValue({
      ...ATTEMPT,
      status: 'IN_PROGRESS',
    });
    await renderAt('/app/practice/att-1/result', 'Practice test');
    expect(await screen.findByText('Question 1 of 2')).toBeInTheDocument();
  });
});

describe('exam runner', () => {
  const answered: AnswerResult = { nextQuestionIndex: 1, remainingSeconds: 25, finished: false };

  function setup(overrides: Partial<PracticeAttempt> = {}) {
    const saveAnswer = vi
      .fn<(input: unknown) => Promise<AnswerResult>>()
      .mockResolvedValue(answered);
    const finish = vi.fn<() => Promise<void>>().mockResolvedValue();
    const resync = vi.fn();
    const attempt = { ...ATTEMPT, status: 'IN_PROGRESS' as const, ...overrides };
    render(
      <QuestionRunner
        attempt={attempt}
        questions={QUESTIONS}
        saveAnswer={saveAnswer}
        finish={finish}
        resync={resync}
      />,
    );
    return { saveAnswer, finish, resync };
  }

  it('saves a chosen option and moves to the next question, never back', async () => {
    const { saveAnswer } = setup();
    expect(screen.getByText('Question 1 of 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: '4' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
    await screen.findByText('Question 2 of 2');
    expect(saveAnswer).toHaveBeenCalledWith({
      questionId: 'q1',
      action: 'ANSWER',
      selectedOptionId: 'b',
    });
    expect(screen.queryByText('What is 2 + 2?')).toBeNull();
    expect(screen.queryByRole('button', { name: /previous|back/i })).toBeNull();
  });

  it('asks for an answer, or a skip, before sending anything', () => {
    const { saveAnswer } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
    expect(screen.getByText('Choose an answer, or skip this question.')).toBeInTheDocument();
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it('skips a question without an answer', async () => {
    const { saveAnswer } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Skip question' }));
    await screen.findByText('Question 2 of 2');
    expect(saveAnswer).toHaveBeenCalledWith({ questionId: 'q1', action: 'SKIP' });
  });

  it('checks a numeric answer, sends it trimmed, and finishes after the last question', async () => {
    const { saveAnswer, finish } = setup({ currentQuestionIndex: 1 });
    expect(screen.getByText('Question 2 of 2')).toBeInTheDocument();
    saveAnswer.mockResolvedValueOnce({
      nextQuestionIndex: 2,
      remainingSeconds: 10,
      finished: true,
    });
    const box = screen.getByRole('textbox', { name: /Your answer/ });
    fireEvent.change(box, { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer and finish' }));
    expect(screen.getByText(/Enter a number such as/)).toBeInTheDocument();
    expect(saveAnswer).not.toHaveBeenCalled();

    fireEvent.change(box, { target: { value: ' -3 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer and finish' }));
    await waitFor(() => {
      expect(finish).toHaveBeenCalledTimes(1);
    });
    expect(saveAnswer).toHaveBeenCalledWith({
      questionId: 'q2',
      action: 'ANSWER',
      answerText: '-3',
    });
  });

  it('does not send the same answer twice while the first is being saved', async () => {
    const { saveAnswer } = setup();
    let release: (value: AnswerResult) => void = () => undefined;
    saveAnswer.mockReturnValue(
      new Promise<AnswerResult>((resolve) => {
        release = resolve;
      }),
    );
    fireEvent.click(screen.getByRole('radio', { name: '4' }));
    const submit = screen.getByRole('button', { name: 'Submit answer' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    fireEvent.click(screen.getByRole('button', { name: 'Skip question' }));
    expect(saveAnswer).toHaveBeenCalledTimes(1);
    await act(async () => {
      release(answered);
      await Promise.resolve();
    });
    await screen.findByText('Question 2 of 2');
  });

  it('stays on the question and says so when saving fails', async () => {
    const { saveAnswer } = setup();
    saveAnswer.mockRejectedValue(new ApiError('network'));
    fireEvent.click(screen.getByRole('radio', { name: '4' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
    expect(await screen.findByText(/could not be saved/)).toBeInTheDocument();
    expect(screen.getByText('Question 1 of 2')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '4' })).toBeChecked();
  });

  it('reloads the attempt when the server disagrees about the current question', async () => {
    const { saveAnswer, resync } = setup();
    saveAnswer.mockRejectedValue(new ApiError('conflict', { status: 409 }));
    fireEvent.click(screen.getByRole('radio', { name: '4' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
    await waitFor(() => {
      expect(resync).toHaveBeenCalledTimes(1);
    });
  });

  it('offers a retry when the final submit fails', async () => {
    const { saveAnswer, finish } = setup({ currentQuestionIndex: 1 });
    saveAnswer.mockResolvedValue({ nextQuestionIndex: 2, remainingSeconds: 5, finished: true });
    finish.mockRejectedValueOnce(new ApiError('network')).mockResolvedValue();
    fireEvent.change(screen.getByRole('textbox', { name: /Your answer/ }), {
      target: { value: '5' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit answer and finish' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Submit test now' }));
    await waitFor(() => {
      expect(finish).toHaveBeenCalledTimes(2);
    });
  });

  describe('with the clock', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    it('skips the question when its own time runs out, then the next question gets a full clock', async () => {
      const { saveAnswer } = setup({ timePerQuestionSeconds: 15, remainingSeconds: 100 });
      expect(screen.getByRole('timer', { name: 'Time left for this question' })).toHaveTextContent(
        '00:15',
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_500);
      });
      expect(saveAnswer).toHaveBeenCalledTimes(1);
      expect(saveAnswer).toHaveBeenCalledWith({ questionId: 'q1', action: 'SKIP' });
      expect(screen.getByText('Question 2 of 2')).toBeInTheDocument();
      expect(screen.getByRole('timer', { name: 'Time left for this question' })).toHaveTextContent(
        '00:15',
      );
    });

    it('submits the test when the total time runs out', async () => {
      const { finish } = setup({ remainingSeconds: 3, timePerQuestionSeconds: 60 });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_500);
      });
      expect(finish).toHaveBeenCalledTimes(1);
    });

    it('marks the last seconds with text as well as styling', async () => {
      setup({ timePerQuestionSeconds: 15, remainingSeconds: 100 });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_500);
      });
      expect(screen.getByText('Time almost up')).toBeInTheDocument();
    });
  });
});
