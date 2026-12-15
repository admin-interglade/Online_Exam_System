import { Card } from '@/components/common/Card';
import { type QuestionDetail } from '@/types/question-bank';

import { DIFFICULTY_LABEL, formatDateTime, TYPE_LABEL } from '../labels';

import styles from '../QuestionBank.module.css';

/** What the student will see and the answer the evaluation expects. */
export function QuestionSummaryCard({ question }: { question: QuestionDetail }) {
  const answer = question.answerKey;
  const answerText =
    answer && typeof answer.text === 'string'
      ? answer.text
      : answer && typeof answer.value === 'number'
        ? String(answer.value)
        : null;
  const rows: [string, string][] = [
    ['Type', TYPE_LABEL[question.type]],
    ['Category', question.category?.name ?? '—'],
    ['Level', question.examLevel?.name ?? 'Any level'],
    ['Topic', question.topic ?? '—'],
    ['Difficulty', DIFFICULTY_LABEL[question.difficulty]],
    ['Marks', String(question.marks)],
    ['Added', formatDateTime(question.createdAt)],
  ];
  return (
    <Card title="Question">
      <div className={styles.form}>
        <p className={styles.stem}>{question.stem}</p>
        {answerText !== null && (
          <p>
            <strong>Correct answer: </strong>
            {answerText}
            {typeof answer?.answerType === 'string' && (
              <span className={styles.muted}> ({answer.answerType.toLowerCase()})</span>
            )}
          </p>
        )}
        {question.options.length > 0 && (
          <ol className={styles.options}>
            {question.options.map((option) => (
              <li key={option.position}>
                {option.label}
                {option.isCorrect && <strong> (correct)</strong>}
              </li>
            ))}
          </ol>
        )}
        {question.explanation && (
          <p>
            <strong>Explanation: </strong>
            {question.explanation}
          </p>
        )}
        {question.imageUrl && (
          <p>
            <a href={question.imageUrl} target="_blank" rel="noopener noreferrer">
              Open the question image
            </a>
          </p>
        )}
        {question.hasStoredImage && (
          <p className={styles.muted}>
            An uploaded image is stored with this question (preview is not available yet).
          </p>
        )}
        {question.similarity && (
          <p className={styles.warning}>Possible duplicate: {question.similarity}</p>
        )}
        <dl className={styles.details}>
          {rows.map(([term, value]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Card>
  );
}
