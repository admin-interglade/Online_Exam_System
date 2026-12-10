import { type ReviewItem, type ReviewOutcome } from '@/types/practice-test';
import { cn } from '@/utils/class-names';

import { REVIEW_STATE_TEXT } from '../practice-model';
import { REVIEW_STATE_ICON } from './review-state-icons';

import styles from '../PracticeTest.module.css';

const STATE_CLASS: Record<ReviewOutcome, string | undefined> = {
  CORRECT: styles.navCorrect,
  INCORRECT: styles.navIncorrect,
  SKIPPED: undefined,
};

export interface ReviewNavigatorProps {
  items: readonly ReviewItem[];
  /** 0-based index of the question on screen. */
  current: number;
  onSelect: (index: number) => void;
}

/**
 * The question numbers in the order of the attempt. Each shows its state with an icon, and a
 * text label for assistive technology; the legend spells the three states out in words, so
 * colour is never the only signal.
 */
export function ReviewNavigator({ items, current, onSelect }: ReviewNavigatorProps) {
  return (
    <nav aria-label="Question navigation" className={styles.stack}>
      <ol className={styles.navigator}>
        {items.map((item, index) => {
          const state = REVIEW_STATE_TEXT[item.outcome];
          return (
            <li key={item.questionId}>
              <button
                type="button"
                className={cn(
                  styles.navButton,
                  STATE_CLASS[item.outcome],
                  index === current && styles.navCurrent,
                )}
                aria-current={index === current ? 'true' : undefined}
                onClick={() => {
                  onSelect(index);
                }}
              >
                {REVIEW_STATE_ICON[item.outcome]}
                <span aria-hidden="true">{item.questionNumber}</span>
                <span className={styles.srOnly}>
                  Question {item.questionNumber}: {state.label}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <ul className={styles.legend} aria-label="Legend">
        {(Object.keys(REVIEW_STATE_TEXT) as ReviewOutcome[]).map((outcome) => (
          <li key={outcome}>
            {REVIEW_STATE_ICON[outcome]} {REVIEW_STATE_TEXT[outcome].label}
          </li>
        ))}
      </ul>
    </nav>
  );
}
