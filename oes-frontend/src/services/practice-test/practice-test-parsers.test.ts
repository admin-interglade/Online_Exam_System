import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseAnswerResult,
  parseAttempt,
  parseAttemptStart,
  parseBegin,
  parsePracticeInfo,
  parseResult,
  parseReview,
  parseSubmit,
} from './practice-test-parsers';

const INFO = {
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

const QUESTIONS = [
  {
    questionId: 'q1',
    order: 1,
    type: 'SINGLE_CHOICE',
    text: '2 + 2?',
    options: [
      { optionId: 'a', text: '3' },
      { optionId: 'b', text: '4' },
    ],
  },
  { questionId: 'q2', order: 2, type: 'NUMERIC', text: '7 - 10?', options: [] },
];

const ATTEMPT = {
  attemptId: 'att-1',
  status: 'IN_PROGRESS',
  categoryId: 'cat-1',
  totalQuestions: 2,
  durationSeconds: 30,
  timePerQuestionSeconds: 15,
  currentQuestionIndex: 1,
  remainingSeconds: 20,
  beganAt: '2026-10-29T10:00:00Z',
  answers: [{ questionId: 'q1', action: 'ANSWER', selectedOptionId: 'b', answerText: null }],
  questions: QUESTIONS,
};

describe('practice information', () => {
  it('reads a student response with the allowance', () => {
    expect(parsePracticeInfo({ data: INFO })).toEqual(INFO);
  });

  it('reads a visitor response with null limit fields', () => {
    const visitor = {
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
    };
    const parsed = parsePracticeInfo({ data: visitor });
    expect(parsed.audience).toBe('VISITOR');
    expect(parsed.dailyLimit).toBeNull();
    expect(parsed.startBlockedReason).toBe('SIGN_IN_REQUIRED');
  });

  it('keeps a known staff reason and turns an unknown one into OTHER', () => {
    const reason = (value: string) =>
      parsePracticeInfo({ data: { ...INFO, canStart: false, startBlockedReason: value } })
        .startBlockedReason;
    expect(reason('STUDENT_ACCOUNT_REQUIRED')).toBe('STUDENT_ACCOUNT_REQUIRED');
    expect(reason('SOMETHING_NEW')).toBe('OTHER');
  });

  it('rejects a broken response instead of guessing', () => {
    expect(() => parsePracticeInfo({ data: { ...INFO, totalQuestions: '30' } })).toThrow(ApiError);
    expect(() => parsePracticeInfo({ data: { ...INFO, startBlockedReason: 7 } })).toThrow(ApiError);
    expect(() => parsePracticeInfo({ data: { ...INFO, remainingAttempts: -1 } })).toThrow(ApiError);
    expect(() => parsePracticeInfo({})).toThrow(ApiError);
  });
});

describe('attempts', () => {
  it('reads a created attempt without needing its questions', () => {
    const start = parseAttemptStart({
      data: {
        attemptId: 'att-1',
        status: 'CREATED',
        categoryId: 'cat-1',
        totalQuestions: 30,
        durationSeconds: 450,
        timePerQuestionSeconds: 15,
        proctoringEnabled: false,
        dailyLimit: 5,
        attemptsUsedToday: 3,
        remainingAttempts: 2,
        resumed: false,
      },
    });
    expect(start).toMatchObject({ attemptId: 'att-1', status: 'CREATED', resumed: false });
  });

  it('reads an in-progress attempt with its saved answers and questions', () => {
    const parsed = parseAttempt({ data: ATTEMPT });
    expect(parsed.currentQuestionIndex).toBe(1);
    expect(parsed.questions).toHaveLength(2);
    expect(parsed.questions?.[1]?.options).toEqual([]);
    expect(parsed.answers[0]?.selectedOptionId).toBe('b');
  });

  it('accepts a finished attempt without questions', () => {
    const parsed = parseAttempt({ data: { ...ATTEMPT, status: 'COMPLETED', questions: null } });
    expect(parsed.questions).toBeNull();
  });

  it('rejects questions that cannot be answered or do not match the total', () => {
    const oneOption = [{ ...QUESTIONS[0], options: [{ optionId: 'a', text: '3' }] }, QUESTIONS[1]];
    expect(() => parseAttempt({ data: { ...ATTEMPT, questions: oneOption } })).toThrow(ApiError);
    expect(() => parseAttempt({ data: { ...ATTEMPT, totalQuestions: 3 } })).toThrow(ApiError);
    expect(() => parseAttempt({ data: { ...ATTEMPT, status: 'PAUSED' } })).toThrow(ApiError);
  });

  it('reads begin, answer and submit responses', () => {
    expect(
      parseBegin({
        data: {
          attemptId: 'a',
          status: 'IN_PROGRESS',
          currentQuestionIndex: 0,
          remainingSeconds: 450,
        },
      }).remainingSeconds,
    ).toBe(450);
    expect(
      parseAnswerResult({ data: { nextQuestionIndex: 2, remainingSeconds: 405, finished: false } }),
    ).toEqual({ nextQuestionIndex: 2, remainingSeconds: 405, finished: false });
    expect(
      parseSubmit({ data: { attemptId: 'a', status: 'COMPLETED', resultAvailable: true } }),
    ).toEqual({ attemptId: 'a', resultAvailable: true });
    expect(() =>
      parseSubmit({ data: { attemptId: 'a', status: 'IN_PROGRESS', resultAvailable: false } }),
    ).toThrow(ApiError);
  });
});

describe('result and review', () => {
  const RESULT = {
    attemptId: 'att-1',
    totalQuestions: 30,
    answeredCount: 25,
    skippedCount: 3,
    unansweredCount: 2,
    correctCount: 20,
    incorrectCount: 5,
    scorePercentage: 66.67,
    timeTakenSeconds: 300,
    completedAt: '2026-10-29T10:05:00Z',
    autoSubmitted: false,
  };

  it('reads the scorecard, allowing a fractional percentage', () => {
    expect(parseResult({ data: RESULT }).scorePercentage).toBe(66.67);
    expect(() => parseResult({ data: { ...RESULT, scorePercentage: 120 } })).toThrow(ApiError);
  });

  it('reads the review with correct answers and explanations', () => {
    const review = parseReview({
      data: {
        attemptId: 'att-1',
        items: [
          {
            order: 1,
            questionId: 'q1',
            type: 'SINGLE_CHOICE',
            text: '2 + 2?',
            options: [
              { optionId: 'a', text: '3', isCorrect: false },
              { optionId: 'b', text: '4', isCorrect: true },
            ],
            selectedOptionId: 'a',
            answerText: null,
            correctAnswer: null,
            outcome: 'INCORRECT',
            explanation: 'Two and two make four.',
          },
        ],
      },
    });
    expect(review.items[0]).toMatchObject({
      outcome: 'INCORRECT',
      explanation: 'Two and two make four.',
    });
    expect(review.items[0]?.options[1]?.isCorrect).toBe(true);
  });
});
