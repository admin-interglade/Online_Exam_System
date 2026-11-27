import { describe, expect, it, vi } from 'vitest';

import { addDays, toIsoDate } from '@/utils/date';

import { samplePublicApi } from './sample-public-api';

vi.mock('./sample-program-config', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  SAMPLE_LATENCY_MS: 0,
}));

const DAYS_PER_YEAR = 365.25;
const yearsAgo = (years: number) =>
  toIsoDate(addDays(new Date(), -Math.round(years * DAYS_PER_YEAR)));
const EXAM_ID = 'exam-l1-spring';

describe('samplePublicApi', () => {
  it('never serves unpublished schedules', async () => {
    const payload = (await samplePublicApi.getExamSchedules()) as { items: { id: string }[] };
    expect(payload.items.map((item) => item.id)).not.toContain('exam-draft');
  });

  it('decides eligibility on the server side, from its own configuration', async () => {
    await expect(
      samplePublicApi.checkEligibility({
        examId: EXAM_ID,
        dateOfBirth: yearsAgo(9),
        gradeId: 'grade-4',
      }),
    ).resolves.toMatchObject({ outcome: 'eligible', category: { id: 'cat-a' } });
    await expect(
      samplePublicApi.checkEligibility({
        examId: EXAM_ID,
        dateOfBirth: yearsAgo(6),
        gradeId: 'grade-1',
      }),
    ).resolves.toMatchObject({ outcome: 'no-category', category: null });
    await expect(
      samplePublicApi.checkEligibility({
        examId: EXAM_ID,
        dateOfBirth: yearsAgo(15),
        gradeId: 'grade-4',
      }),
    ).resolves.toMatchObject({ outcome: 'not-eligible' });
  });

  it('rejects future birth dates and unknown grades as validation errors', async () => {
    const future = toIsoDate(addDays(new Date(), 3));
    await expect(
      samplePublicApi.checkEligibility({
        dateOfBirth: future,
        gradeId: 'grade-4',
        examId: EXAM_ID,
      }),
    ).rejects.toMatchObject({ kind: 'validation' });
    await expect(
      samplePublicApi.checkEligibility({
        dateOfBirth: yearsAgo(9),
        gradeId: 'grade-99',
        examId: EXAM_ID,
      }),
    ).rejects.toMatchObject({ kind: 'validation' });
  });
});
