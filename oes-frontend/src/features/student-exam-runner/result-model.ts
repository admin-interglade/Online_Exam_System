import { type RankSet, type ResultOutcome } from '@/types/exam-evaluation';

/** Pure helpers of the result page (no React, no network). */

/** Marks and percentages show at most two decimals, without trailing zeros: 52.5, 75, 91.43. */
export function formatNumber(value: number): string {
  return String(Number(value.toFixed(2)));
}

export function formatMarks(score: number, maximum: number): string {
  return `${formatNumber(score)} / ${formatNumber(maximum)}`;
}

export function formatPercent(value: number): string {
  return `${formatNumber(value)}%`;
}

/** "LEVEL_2" → "Level 2". The level code comes from the backend; nothing is hardcoded here. */
export function levelLabel(code: string): string {
  const words = code
    .trim()
    .split(/[_\s-]+/)
    .filter((word) => word !== '');
  if (words.length === 0) return code;
  return words
    .map((word, index) =>
      index === 0 ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : word,
    )
    .join(' ');
}

export const OUTCOME_LABEL: Readonly<Record<ResultOutcome, string>> = {
  PASS: 'Pass',
  FAIL: 'Fail',
};

export interface RankCard {
  readonly key: 'overall' | 'category' | 'school';
  readonly label: string;
  /** The rank, or null when there is no ranking for this group. */
  readonly rank: number | null;
  readonly total: number | null;
}

const RANK_LABELS: readonly { key: RankCard['key']; label: string }[] = [
  { key: 'overall', label: 'Overall rank' },
  { key: 'category', label: 'Category rank' },
  { key: 'school', label: 'School rank' },
];

/** The three rank cards, always in the same order; a missing rank is shown as "Not ranked". */
export function rankCards(rank: RankSet, totals: RankSet): RankCard[] {
  return RANK_LABELS.map(({ key, label }) => ({
    key,
    label,
    rank: rank[key],
    total: totals[key],
  }));
}

export function rankText(card: RankCard): string {
  if (card.rank === null) return 'Not ranked';
  return `#${String(card.rank)}`;
}

export function rankOfText(card: RankCard): string | null {
  if (card.rank === null || card.total === null) return null;
  return `of ${String(card.total)}`;
}

/** The bar width of a section: clamped, so a bad number can never overflow the track. */
export function barWidth(percentage: number): string {
  return `${String(Math.min(100, Math.max(0, Math.round(percentage))))}%`;
}
