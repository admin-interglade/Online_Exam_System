import { type ApiError } from '@/services/api/api-error';
import {
  type QualificationStatus,
  type ResultOutcome,
  type SectionAnalysis,
  type StudentResult,
} from '@/types/exam-evaluation';
import { type Tone } from '@/types/ui';

/**
 * Pure helpers of the student result page (no React, no network). They only format what the
 * backend sent: no mark, rank or qualification is ever calculated here.
 */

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

/** "+10.5", "-8", "0": a difference always shows its sign. */
export function formatSigned(value: number): string {
  const text = formatNumber(value);
  return value > 0 ? `+${text}` : text;
}

/** "15 November 2026"; an unreadable date is a dash, never a guess. */
export function formatPublishedDate(iso: string | null, locale = 'en-IN'): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(
    date,
  );
}

/** "INR 250.00" style amounts, locale aware. */
export function formatFee(amount: number, currency: string, locale = 'en-IN'): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

export const OUTCOME_LABEL: Readonly<Record<ResultOutcome, string>> = {
  PASS: 'Pass',
  FAIL: 'Fail',
};

export const QUALIFICATION_META: Readonly<
  Record<QualificationStatus, { readonly label: string; readonly tone: Tone }>
> = {
  QUALIFIED: { label: 'Qualified', tone: 'success' },
  NOT_QUALIFIED: { label: 'Not qualified', tone: 'warning' },
  PENDING: { label: 'Pending', tone: 'info' },
  NOT_ELIGIBLE: { label: 'Not eligible', tone: 'neutral' },
};

export interface RankCard {
  readonly key: 'overall' | 'category' | 'school';
  readonly label: string;
  /** The rank, or null when there is no ranking for this group. */
  readonly rank: number | null;
  readonly total: number | null;
}

/** The three rank cards, always in the same order; a missing rank is shown as "Not ranked". */
export function rankCards(result: StudentResult['result']): RankCard[] {
  return [
    {
      key: 'overall',
      label: 'Overall rank',
      rank: result.overallRank,
      total: result.totals.overall,
    },
    {
      key: 'category',
      label: 'Category rank',
      rank: result.categoryRank,
      total: result.totals.category,
    },
    { key: 'school', label: 'School rank', rank: result.schoolRank, total: result.totals.school },
  ];
}

export function rankText(card: RankCard): string {
  if (card.rank === null) return 'Not ranked';
  return `#${String(card.rank)}`;
}

export function rankOfText(card: RankCard): string | null {
  if (card.rank === null || card.total === null) return null;
  return `of ${String(card.total)}`;
}

/** A bar width in percent of the section maximum: clamped, so a bad number never overflows. */
export function barWidth(value: number, maximum = 100): string {
  if (maximum <= 0) return '0%';
  const percent = (value / maximum) * 100;
  return `${String(Math.min(100, Math.max(0, Math.round(percent))))}%`;
}

export interface ComparisonBar {
  readonly key: 'you' | 'average' | 'topper';
  readonly label: string;
  readonly value: number;
  readonly width: string;
}

/**
 * The visual comparison of one section: the student's score against the anonymous average and
 * top score, on the section's maximum. Empty when the backend sent no aggregates.
 */
export function comparisonBars(section: SectionAnalysis): ComparisonBar[] {
  if (section.averageScore === null || section.topperScore === null) return [];
  const bar = (key: ComparisonBar['key'], label: string, value: number): ComparisonBar => ({
    key,
    label,
    value,
    width: barWidth(value, section.maxMarks),
  });
  return [
    bar('you', 'Your score', section.marksObtained),
    bar('average', 'Section average', section.averageScore),
    bar('topper', 'Topper score', section.topperScore),
  ];
}

/** How the result request failed, in the student's words. */
export type ResultFailure =
  'NOT_PUBLISHED' | 'IN_PROGRESS' | 'NOT_FOUND' | 'SIGNED_OUT' | 'FORBIDDEN' | 'OTHER';

export function resultFailure(error: ApiError): ResultFailure {
  if (error.code === 'RESULT_NOT_PUBLISHED') return 'NOT_PUBLISHED';
  if (error.code === 'ATTEMPT_NOT_ACTIVE') return 'IN_PROGRESS';
  if (error.kind === 'notFound' || error.kind === 'validation') return 'NOT_FOUND';
  if (error.kind === 'unauthorized') return 'SIGNED_OUT';
  if (error.kind === 'forbidden') return 'FORBIDDEN';
  return 'OTHER';
}

/** The download failed: why, without technical detail. */
/** Readable text for a failed scorecard download (the backend's code decides the case). */
export function scorecardErrorText(error: ApiError): string {
  if (error.code === 'RESULT_NOT_PUBLISHED') return 'Your result has not been published yet.';
  if (error.code === 'RESULT_DOWNLOAD_UNAVAILABLE') {
    return 'Scorecard download is not available for this exam.';
  }
  if (error.kind === 'conflict') {
    return 'Your scorecard cannot be downloaded right now. Please try again later.';
  }
  if (error.kind === 'notFound') return 'This result could not be found.';
  if (error.kind === 'network' || error.kind === 'timeout') {
    return 'The download failed. Check your connection and try again.';
  }
  return 'The download failed. Please try again.';
}
