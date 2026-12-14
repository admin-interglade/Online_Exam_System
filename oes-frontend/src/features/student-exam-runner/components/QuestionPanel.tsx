import { useState } from 'react';
import { Bookmark, BookmarkCheck, ChevronLeft, ChevronRight, Eraser } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { type RunnerAnswer, type RunnerQuestion } from '@/types/exam-runner';

import { type PendingAnswer } from '../answer-queue';

import styles from '../ExamRunner.module.css';

interface QuestionPanelProps {
  question: RunnerQuestion;
  total: number;
  sectionName: string | null;
  answer: RunnerAnswer | null;
  pending: PendingAnswer | undefined;
  disabled: boolean;
  reviewBusy: boolean;
  hasPrevious: boolean;
  hasNext: boolean;
  onChoose: (optionId: string) => void;
  onType: (text: string) => void;
  onClear: () => void;
  onToggleReview: () => void;
  onRetry: () => void;
  onPrevious: () => void;
  onNext: () => void;
}

function NumericField({
  initial,
  disabled,
  label,
  onType,
}: {
  initial: string;
  disabled: boolean;
  label: string;
  onType: (text: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <label className={styles.numeric}>
      <span>{label}</span>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        disabled={disabled}
        maxLength={40}
        onChange={(event) => {
          setValue(event.target.value);
          onType(event.target.value);
        }}
      />
    </label>
  );
}

export function QuestionPanel({
  question,
  total,
  sectionName,
  answer,
  pending,
  disabled,
  reviewBusy,
  hasPrevious,
  hasNext,
  onChoose,
  onType,
  onClear,
  onToggleReview,
  onRetry,
  onPrevious,
  onNext,
}: QuestionPanelProps) {
  const selected = answer && 'optionId' in answer ? answer.optionId : null;
  const typed = answer && 'text' in answer ? answer.text : '';
  const hasAnswer = answer !== null;
  return (
    <section className={styles.question} aria-labelledby="question-title">
      <div className={styles.questionHead}>
        <h2 id="question-title" className={styles.questionTitle}>
          Question {question.questionNumber} of {total}
        </h2>
        {sectionName ? <span className={styles.muted}>{sectionName}</span> : null}
      </div>
      <p className={styles.questionText}>{question.questionText}</p>

      {question.questionType === 'NUMERIC' ? (
        <NumericField
          key={question.questionId}
          initial={typed}
          disabled={disabled}
          label="Your answer (a number)"
          onType={onType}
        />
      ) : (
        <fieldset className={styles.options} disabled={disabled}>
          <legend className={styles.srOnly}>Answer options</legend>
          {question.options.map((option) => (
            <label
              key={option.optionId}
              className={styles.option}
              data-selected={selected === option.optionId || undefined}
            >
              <input
                type="radio"
                name={`question-${question.questionId}`}
                checked={selected === option.optionId}
                onChange={() => {
                  onChoose(option.optionId);
                }}
              />
              <span className={styles.optionLabel}>{option.label}</span>
              <span>{option.text}</span>
            </label>
          ))}
        </fieldset>
      )}

      {pending?.state === 'FAILED' ? (
        <p className={styles.saveWarning} role="alert">
          {pending.error?.message ?? 'This answer is not saved yet.'}{' '}
          {pending.error?.kind === 'invalid' ? null : (
            <Button variant="link" size="sm" onClick={onRetry}>
              Retry now
            </Button>
          )}
        </p>
      ) : null}

      <div className={styles.questionActions}>
        <Button
          variant="secondary"
          leadingIcon={<Eraser aria-hidden="true" />}
          onClick={onClear}
          disabled={disabled || !hasAnswer}
        >
          Clear Answer
        </Button>
        <Button
          variant="secondary"
          leadingIcon={
            question.markedForReview ? (
              <BookmarkCheck aria-hidden="true" />
            ) : (
              <Bookmark aria-hidden="true" />
            )
          }
          aria-pressed={question.markedForReview}
          onClick={onToggleReview}
          disabled={disabled}
          loading={reviewBusy}
        >
          {question.markedForReview ? 'Unmark for Review' : 'Mark for Review'}
        </Button>
        <span className={styles.spacer} />
        <Button
          variant="secondary"
          leadingIcon={<ChevronLeft aria-hidden="true" />}
          onClick={onPrevious}
          disabled={disabled || !hasPrevious}
        >
          Previous
        </Button>
        <Button
          variant="primary"
          trailingIcon={<ChevronRight aria-hidden="true" />}
          onClick={onNext}
          disabled={disabled || !hasNext}
        >
          Next
        </Button>
      </div>
    </section>
  );
}
