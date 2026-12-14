import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import { RAW_PAST, RAW_UPCOMING } from './fixtures';
import { fallbackCalendarName, fileNameFromDisposition, parseMyExams } from './my-exams-service';

const page = { page: 1, limit: 10, total: 1, totalPages: 1 };
const envelope = (data: Record<string, unknown>) => ({
  data: {
    serverTime: '2026-11-13T00:00:00.000Z',
    timezone: 'Asia/Kolkata',
    filters: { levels: [{ level: 'LEVEL_1', levelName: 'Level 1' }], examCycles: ['2026-27'] },
    ...data,
  },
});

describe('parseMyExams', () => {
  it('reads the documented response, one tab at a time', () => {
    const parsed = parseMyExams(
      envelope({ upcoming: { items: [RAW_UPCOMING], pagination: page } }),
    );
    expect(parsed.past).toBeNull();
    expect(parsed.upcoming?.items[0]).toMatchObject({ examId: 'exam-1', status: 'UPCOMING' });
    expect(parsed.upcoming?.pagination).toEqual(page);
    expect(parsed.filters.examCycles).toEqual(['2026-27']);
  });

  it('never offers an action the server did not name, whatever the flag says', () => {
    const parsed = parseMyExams(
      envelope({
        upcoming: { items: [{ ...RAW_UPCOMING, canStart: true, action: null }], pagination: page },
      }),
    );
    expect(parsed.upcoming?.items[0]?.canStart).toBe(false);
  });

  it('drops the marks and actions of a result that is not published', () => {
    const parsed = parseMyExams(
      envelope({
        past: { items: [{ ...RAW_PAST, resultStatus: 'PENDING' }], pagination: page },
      }),
    );
    expect(parsed.past?.items[0]).toMatchObject({
      score: null,
      totalMarks: null,
      percentage: null,
      qualificationStatus: null,
      hasResult: false,
      hasScorecard: false,
    });
  });

  it('refuses unknown statuses instead of guessing', () => {
    for (const broken of [
      envelope({ upcoming: { items: [{ ...RAW_UPCOMING, status: 'OPEN' }], pagination: page } }),
      envelope({ past: { items: [{ ...RAW_PAST, resultStatus: 'WITHHELD' }], pagination: page } }),
      envelope({ past: { items: [{ ...RAW_PAST, score: '82' }], pagination: page } }),
    ]) {
      expect(() => parseMyExams(broken)).toThrow(ApiError);
    }
  });
});

describe('calendar file names', () => {
  it('uses the server’s name, reduced to safe characters', () => {
    expect(fileNameFromDisposition('attachment; filename="level-1-exam.ics"')).toBe(
      'level-1-exam.ics',
    );
    expect(fileNameFromDisposition("attachment; filename*=UTF-8''level%201.ics")).toBe(
      'level-1.ics',
    );
    expect(fileNameFromDisposition('attachment; filename="../../etc/passwd"')).toBe('etcpasswd');
    expect(fileNameFromDisposition(undefined)).toBeNull();
  });

  it('falls back to the exam name', () => {
    expect(fallbackCalendarName('Abacus Championship - Level 1')).toBe(
      'abacus-championship-level-1.ics',
    );
    expect(fallbackCalendarName('日本')).toBe('exam.ics');
  });
});
