import { Check, CircleMinus, X } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type ReviewItem } from '@/types/practice-test';
import { cn } from '@/utils/class-names';

import { OUTCOME_TEXT } from '../practice-model';

import styles from '../PracticeTest.module.css';

const OUTCOME_ICON = {
  CORRECT: <Check aria-hidden="true" />,
  INCORRECT: <X aria-hidden="true" />,
  SKIPPED: <CircleMinus aria-hidden="true" />,
} as const;

/** The answers of a finished test, with the correct answer and explanation of each question. */
export function ReviewList({ items }: { items: readonly ReviewItem[] }) {
  return (
    <ol className={styles.reviewList} aria-label="Answer review">
      {items.map((item) => {
        const outcome = OUTCOME_TEXT[item.outcome];
        return (
          <li key={item.questionId} className={styles.reviewItem}>
            <div className={styles.reviewHead}>
              <h3 className={styles.questionText}>
                {item.order}. {item.text}
              </h3>
              <Badge tone={outcome.tone} icon={OUTCOME_ICON[item.outcome]}>
                {outcome.label}
              </Badge>
            </div>

            {item.type === 'NUMERIC' ? (
              <dl className={styles.facts}>
                <div className={styles.fact}>
                  <dt>Your answer</dt>
                  <dd>{item.answerText ?? 'No answer'}</dd>
                </div>
                <div className={styles.fact}>
                  <dt>Correct answer</dt>
                  <dd>{item.correctAnswer ?? 'Not available'}</dd>
                </div>
              </dl>
            ) : (
              <ul className={styles.options} aria-label="Options">
                {item.options.map((option) => {
                  const chosen = option.optionId === item.selectedOptionId;
                  return (
                    <li
                      key={option.optionId}
                      className={cn(
                        styles.option,
                        option.isCorrect && styles.optionCorrect,
                        chosen && !option.isCorrect && styles.optionChosenWrong,
                      )}
                    >
                      <span>{option.text}</span>
                      {option.isCorrect && <Badge tone="success">Correct answer</Badge>}
                      {chosen && <Badge tone="info">Your answer</Badge>}
                    </li>
                  );
                })}
              </ul>
            )}

            {item.explanation && (
              <p className={styles.explanation}>
                <strong>Explanation: </strong>
                {item.explanation}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
