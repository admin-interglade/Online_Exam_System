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
    categoryName: 'Junior',
    status: 'COMPLETED',
    totalQuestions: 30,
    answeredCount: 25,
    skippedCount: 3,
    unansweredCount: 5,
    correctCount: 20,
    incorrectCount: 5,
    score: 20,
    totalMarks: 30,
    scorePercentage: 66.67,
    timeTakenSeconds: 300,
    durationSeconds: 450,
    completedAt: '2026-10-29T10:05:00Z',
    submittedAt: '2026-10-29T10:05:00Z',
    autoSubmitted: false,
    sectionPerformance: [],
  };

  it('reads the scorecard, allowing a fractional percentage', () => {
    expect(parseResult({ data: RESULT }).scorePercentage).toBe(66.67);
    expect(() => parseResult({ data: { ...RESULT, scorePercentage: 120 } })).toThrow(ApiError);
  });

  it('reads the marks, duration and counts exactly as the backend sent them', () => {
    const result = parseResult({ data: { ...RESULT, score: 19.5, totalMarks: 30.25 } });
    expect(result).toMatchObject({
      categoryName: 'Junior',
      score: 19.5,
      totalMarks: 30.25,
      durationSeconds: 450,
      submittedAt: '2026-10-29T10:05:00Z',
      sectionPerformance: [],
    });
    // Unanswered is every question not answered; skipped is a subset of it, never added to it.
    expect(result.unansweredCount).toBe(5);
    expect(result.skippedCount).toBe(3);
    expect(result.correctCount + result.incorrectCount + result.unansweredCount).toBe(
      result.totalQuestions,
    );
  });

  it('treats a missing section list as none and reads sections when present', () => {
    const { sectionPerformance: _omitted, ...withoutSections } = RESULT;
    expect(parseResult({ data: withoutSections }).sectionPerformance).toEqual([]);
    const sections = parseResult({
      data: {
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
      },
    }).sectionPerformance;
    expect(sections).toEqual([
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
    ]);
  });

  it('refuses a scorecard without its marks or with impossible values', () => {
    const { score: _score, ...noScore } = RESULT;
    expect(() => parseResult({ data: noScore })).toThrow(ApiError);
    expect(() => parseResult({ data: { ...RESULT, totalMarks: -1 } })).toThrow(ApiError);
    expect(() => parseResult({ data: { ...RESULT, durationSeconds: 'x' } })).toThrow(ApiError);
    expect(() => parseResult({ data: { ...RESULT, sectionPerformance: [{}] } })).toThrow(ApiError);
  });

  const REVIEW_ITEM = {
    order: 1,
    questionNumber: 1,
    questionId: 'q1',
    type: 'SINGLE_CHOICE',
    text: '2 + 2?',
    options: [
      { optionId: 'a', text: '3', isCorrect: false },
      { optionId: 'b', text: '4', isCorrect: true },
    ],
    selectedOptionId: 'a',
    answerText: null,
    selectedAnswer: '3',
    correctOptionId: 'b',
    correctAnswer: null,
    outcome: 'INCORRECT',
    isAnswered: true,
    isCorrect: false,
    marksAwarded: 0,
    maxMarks: 1,
    explanation: 'Two and two make four.',
    studyMaterials: [],
  };
  const REVIEW = {
    attemptId: 'att-1',
    status: 'COMPLETED',
    categoryName: 'Junior',
    submittedAt: '2026-10-29T10:05:00Z',
    totalQuestions: 1,
    score: 0,
    totalMarks: 1,
    scorePercentage: 0,
    items: [REVIEW_ITEM],
    studyMaterials: [
      {
        id: 'm1',
        title: 'Basic Addition',
        description: 'Practise adding.',
        materialType: 'LINK',
        url: 'https://example.org/addition',
      },
    ],
  };

  it('reads the review with correct answers, marks and explanations', () => {
    const review = parseReview({ data: REVIEW });
    expect(review).toMatchObject({
      categoryName: 'Junior',
      submittedAt: '2026-10-29T10:05:00Z',
      score: 0,
      totalMarks: 1,
      totalQuestions: 1,
    });
    expect(review.items[0]).toMatchObject({
      questionNumber: 1,
      outcome: 'INCORRECT',
      isAnswered: true,
      isCorrect: false,
      marksAwarded: 0,
      maxMarks: 1,
      selectedAnswer: '3',
      correctOptionId: 'b',
      explanation: 'Two and two make four.',
    });
    expect(review.items[0]?.options[1]?.isCorrect).toBe(true);
    expect(review.studyMaterials).toEqual([
      {
        id: 'm1',
        title: 'Basic Addition',
        description: 'Practise adding.',
        materialType: 'LINK',
        url: 'https://example.org/addition',
      },
    ]);
  });

  it('reads an unanswered question with no selection and no explanation', () => {
    const { explanation: _explanation, ...withoutExplanation } = REVIEW_ITEM;
    const review = parseReview({
      data: {
        ...REVIEW,
        items: [
          {
            ...withoutExplanation,
            outcome: 'SKIPPED',
            isAnswered: false,
            isCorrect: null,
            selectedOptionId: null,
            selectedAnswer: null,
          },
        ],
      },
    });
    expect(review.items[0]).toMatchObject({
      outcome: 'SKIPPED',
      isAnswered: false,
      isCorrect: null,
      selectedAnswer: null,
      explanation: null,
    });
  });

  it('never fails the review because of study materials', () => {
    const { studyMaterials: _materials, ...withoutMaterials } = REVIEW;
    expect(parseReview({ data: withoutMaterials }).studyMaterials).toEqual([]);
    expect(parseReview({ data: { ...REVIEW, studyMaterials: 'nope' } }).studyMaterials).toEqual([]);
    const broken = parseReview({
      data: {
        ...REVIEW,
        items: [
          {
            ...REVIEW_ITEM,
            studyMaterials: [{ id: 'x' }, 7, { id: 'm2', title: 'Ok', url: 'https://a.b' }],
          },
        ],
        studyMaterials: [{ title: 'No id', url: 'https://a.b' }, REVIEW.studyMaterials[0]],
      },
    });
    expect(broken.studyMaterials.map((item) => item.id)).toEqual(['m1']);
    expect(broken.items[0]?.studyMaterials.map((item) => item.id)).toEqual(['m2']);
  });

  it('refuses a review item without its marks or question number', () => {
    const { marksAwarded: _marks, ...noMarks } = REVIEW_ITEM;
    expect(() => parseReview({ data: { ...REVIEW, items: [noMarks] } })).toThrow(ApiError);
    const { questionNumber: _number, ...noNumber } = REVIEW_ITEM;
    expect(() => parseReview({ data: { ...REVIEW, items: [noNumber] } })).toThrow(ApiError);
  });
});
