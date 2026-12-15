import { type Difficulty, type QuestionType, type ReviewStatus } from '@/types/question-bank';
import { type Tone } from '@/types/ui';

export const STATUS_LABEL: Readonly<Record<ReviewStatus, string>> = {
  DRAFT: 'Draft',
  PENDING_REVIEW: 'Pending review',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
};

export const STATUS_TONE: Readonly<Record<ReviewStatus, Tone>> = {
  DRAFT: 'neutral',
  PENDING_REVIEW: 'warning',
  APPROVED: 'success',
  REJECTED: 'error',
};

export const DIFFICULTY_LABEL: Readonly<Record<Difficulty, string>> = {
  EASY: 'Easy',
  MEDIUM: 'Medium',
  HARD: 'Hard',
};

export const TYPE_LABEL: Readonly<Record<QuestionType, string>> = {
  SINGLE_CHOICE: 'Single choice',
  MULTIPLE_CHOICE: 'Multiple choice',
  TRUE_FALSE: 'True / false',
  NUMERIC: 'Numeric',
  SHORT_TEXT: 'Short text',
};

const DATE_TIME = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

export function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : DATE_TIME.format(date);
}
