import { Badge } from '@/components/common/Badge';
import { type ReviewItem } from '@/types/practice-test';
import { cn } from '@/utils/class-names';

import { formatMarks, REVIEW_STATE_TEXT } from '../practice-model';
import { REVIEW_STATE_ICON } from './review-state-icons';
import { StudyMaterials } from './StudyMaterials';

import styles from '../PracticeTest.module.css';

/**
 * One reviewed question: the text, the student's answer next to the correct one, the marks, and
 * the explanation when there is one. Correct and chosen options carry text labels as well as a
 * border, and an unanswered question says so.
 */
export function ReviewQuestion({ item }: { item: ReviewItem }) {
  const state = REVIEW_STATE_TEXT[item.outcome];
  return (
    <article className={styles.reviewItem} aria-label={`Question ${String(item.questionNumber)}`}>
      <div className={styles.reviewHead}>
        <h2 className={styles.questionText}>
          Question {item.questionNumber}. {item.text}
        </h2>
        <Badge tone={state.tone} icon={REVIEW_STATE_ICON[item.outcome]}>
          {state.label}
        </Badge>
      </div>

      {!item.isAnswered && <p className={styles.note}>You did not answer this question.</p>}

      {item.type === 'NUMERIC' ? (
        <dl className={styles.facts}>
          <div className={styles.fact}>
            <dt>Your answer</dt>
            <dd>{item.selectedAnswer ?? item.answerText ?? 'No answer'}</dd>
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

      <p>
        <strong>Marks: </strong>
        {formatMarks(item.marksAwarded)} of {formatMarks(item.maxMarks)}
      </p>

      {item.explanation ? (
        <p className={styles.explanation}>
          <strong>Explanation: </strong>
          {item.explanation}
        </p>
      ) : (
        <p className={styles.note}>No explanation is available for this question.</p>
      )}

      {item.studyMaterials.length > 0 && (
        <StudyMaterials
          materials={item.studyMaterials}
          headingId={`question-${item.questionId}-materials`}
        />
      )}
    </article>
  );
}
