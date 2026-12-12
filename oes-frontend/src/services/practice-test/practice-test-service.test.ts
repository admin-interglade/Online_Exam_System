import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { http } from '@/services/api/api-client';

import { practiceTestService } from './practice-test-service';
import { VISITOR_TOKEN_HEADER, visitorAttempts } from './visitor-attempts';

const TOKEN = 'V'.repeat(43);

const started = (accessToken: string | null) => ({
  data: {
    attemptId: 'att-1',
    testType: 'PRACTICE',
    categoryId: 'cat-1',
    status: 'CREATED',
    totalQuestions: 2,
    durationSeconds: 30,
    timePerQuestionSeconds: 15,
    proctoringEnabled: false,
    dailyLimit: 10,
    attemptsUsedToday: 1,
    remainingAttempts: 9,
    resumed: false,
    createdAt: '2026-10-29T10:00:00+05:30',
    accessToken,
    questions: [],
  },
});

beforeEach(() => {
  visitorAttempts.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  visitorAttempts.clear();
});

describe('visitor practice attempts', () => {
  it('remembers the secret returned once, in this tab only', async () => {
    vi.spyOn(http, 'post').mockResolvedValue(started(TOKEN));
    const result = await practiceTestService.createAttempt('cat-1');
    expect(result.accessToken).toBe(TOKEN);
    expect(visitorAttempts.tokenFor('att-1')).toBe(TOKEN);
    expect(sessionStorage.getItem('oes.practice-visitor-attempts')).toContain('att-1');
    expect(localStorage.getItem('oes.practice-visitor-attempts')).toBeNull();
  });

  it('remembers nothing for a signed-in student', async () => {
    vi.spyOn(http, 'post').mockResolvedValue(started(null));
    await practiceTestService.createAttempt(null);
    expect(visitorAttempts.tokenFor('att-1')).toBeNull();
  });

  it('sends the secret with every call of its own attempt and opts out of the session layer', async () => {
    visitorAttempts.remember('att-1', TOKEN);
    const get = vi.spyOn(http, 'get').mockRejectedValue(new Error('stop'));
    const post = vi.spyOn(http, 'post').mockRejectedValue(new Error('stop'));
    await practiceTestService.fetchAttempt('att-1').catch(() => null);
    await practiceTestService.fetchResult('att-1').catch(() => null);
    await practiceTestService.fetchReview('att-1').catch(() => null);
    await practiceTestService.begin('att-1').catch(() => null);
    await practiceTestService
      .answer('att-1', { questionId: 'q1', action: 'SKIP' })
      .catch(() => null);
    await practiceTestService.submit('att-1').catch(() => null);
    const options = [
      ...get.mock.calls.map((call) => call[1]),
      ...post.mock.calls.map((call) => call[2]),
    ];
    expect(options).toHaveLength(6);
    for (const option of options) {
      expect(option).toMatchObject({
        skipAuthHandling: true,
        headers: { [VISITOR_TOKEN_HEADER]: TOKEN },
      });
    }
  });

  it("never sends one attempt's secret to another attempt, or any secret for a student", async () => {
    visitorAttempts.remember('att-1', TOKEN);
    const get = vi.spyOn(http, 'get').mockRejectedValue(new Error('stop'));
    await practiceTestService.fetchAttempt('att-2').catch(() => null);
    expect(get.mock.calls[0]?.[1]).not.toHaveProperty('headers');
    expect(get.mock.calls[0]?.[1]).not.toHaveProperty('skipAuthHandling');
  });

  it('keeps only the most recent attempts', () => {
    for (let index = 0; index < 25; index += 1)
      visitorAttempts.remember(`a${String(index)}`, TOKEN);
    expect(visitorAttempts.tokenFor('a0')).toBeNull();
    expect(visitorAttempts.tokenFor('a24')).toBe(TOKEN);
    visitorAttempts.forget('a24');
    expect(visitorAttempts.tokenFor('a24')).toBeNull();
  });

  it('ignores corrupted storage', () => {
    sessionStorage.setItem('oes.practice-visitor-attempts', '{not json');
    expect(visitorAttempts.tokenFor('att-1')).toBeNull();
    sessionStorage.setItem('oes.practice-visitor-attempts', JSON.stringify({ 'att-1': 5 }));
    expect(visitorAttempts.tokenFor('att-1')).toBeNull();
  });
});
