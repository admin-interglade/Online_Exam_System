import {
  type MaterialProgress,
  type PlanPracticeTest,
  type PlanStatus,
  type ProgressHistoryPoint,
} from '@/types/improvement-plan';

import { PLAN_CONTENT } from './content/improvement-plan-content';

/** Pure helpers for the improvement plan page: the server computes every number shown. */

export function clampPercent(value: number): number {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : 0;
}

export type ProgressBand = keyof typeof PLAN_CONTENT.progress.bands;

/** Encouraging copy bands of overall progress: 0, under 40, under 80, 80 and up. */
export function progressBand(overall: number): ProgressBand {
  const value = clampPercent(overall);
  if (value === 0) return 'start';
  if (value < 40) return 'early';
  if (value < 80) return 'mid';
  return 'high';
}

export const bandMessage = (overall: number): string =>
  PLAN_CONTENT.progress.bands[progressBand(overall)];

/** Mark as done needs the server to have seen the material opened; a done one stays done. */
export function canMarkDone(progress: MaterialProgress, planStatus: PlanStatus): boolean {
  return (
    planStatus === 'ACTIVE' &&
    !progress.completed &&
    progress.state !== 'COMPLETED' &&
    (progress.viewed || progress.state === 'STARTED')
  );
}

export type PracticeAction = 'start' | 'continue' | 'again';

export function practiceAction(test: Pick<PlanPracticeTest, 'status'>): PracticeAction {
  if (test.status === 'IN_PROGRESS') return 'continue';
  return test.status === 'COMPLETED' ? 'again' : 'start';
}

export const formatScore = (value: number): string => `${String(Math.round(value * 10) / 10)}%`;

export function formatDay(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export interface TopicSeries {
  topic: string;
  points: { key: string; label: string; detail: string; value: number }[];
}

/** Groups the history (ascending by date) into one series per topic, in first-seen order. */
export function seriesByTopic(history: readonly ProgressHistoryPoint[]): TopicSeries[] {
  const series = new Map<string, TopicSeries>();
  for (const point of history) {
    const key = point.topicId ?? point.topic;
    const entry = series.get(key) ?? { topic: point.topic, points: [] };
    entry.points.push({
      key: `${point.practiceTestId}:${point.date}:${String(entry.points.length)}`,
      label: formatDay(point.date),
      detail: formatDay(point.date),
      value: point.score,
    });
    series.set(key, entry);
  }
  return [...series.values()];
}
