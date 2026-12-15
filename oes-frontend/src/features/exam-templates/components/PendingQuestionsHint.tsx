import { Link } from 'react-router';

import { ROUTES } from '@/app/routes/paths';
import { usePendingQuestionCount } from '@/hooks/use-question-bank-queries';
import { type ValidationShortfall } from '@/types/exam-templates';

import styles from '../ExamTemplates.module.css';

export interface PendingQuestionsHintProps {
  categoryId: string;
  examLevelId: string;
  shortfall: ValidationShortfall;
}

/**
 * A short section may only be waiting for review: imported questions are PENDING_REVIEW until
 * approved. Shows how many matching ones wait, with a link to review them. Silent when the count
 * is zero or cannot be read (the validation result itself is unaffected).
 */
export function PendingQuestionsHint({
  categoryId,
  examLevelId,
  shortfall,
}: PendingQuestionsHintProps) {
  const pending = usePendingQuestionCount({
    categoryId,
    examLevelId,
    topics: shortfall.topics,
    difficulty: shortfall.difficulty,
  });
  const count = pending.data ?? 0;
  if (count === 0) return null;
  const params = new URLSearchParams({
    reviewStatus: 'PENDING_REVIEW',
    categoryId,
    usableAtLevelId: examLevelId,
  });
  if (shortfall.topics.length > 0) params.set('topic', shortfall.topics.join(','));
  if (shortfall.difficulty) params.set('difficulty', shortfall.difficulty);
  return (
    <span className={styles.muted}>
      {String(count)} matching {count === 1 ? 'question is' : 'questions are'} pending review.{' '}
      <Link to={`${ROUTES.QUESTION_BANK}?${params.toString()}`}>Review them</Link>
    </span>
  );
}
