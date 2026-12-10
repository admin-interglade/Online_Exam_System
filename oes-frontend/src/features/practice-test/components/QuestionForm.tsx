import { type SyntheticEvent, useState } from 'react';
import { SkipForward } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { TextInput } from '@/components/inputs/TextInput';
import { type AnswerInput, type PracticeQuestion } from '@/types/practice-test';

import { MAX_ANSWER_LENGTH, numericAnswerError } from '../practice-model';

import styles from '../PracticeTest.module.css';

export interface QuestionFormProps {
  question: PracticeQuestion;
  /** True while an answer is being saved or the test is finishing. */
  disabled: boolean;
  isLast: boolean;
  onSubmit: (input: AnswerInput) => void;
}

/**
 * One question: radios for choice questions, a text box for NUMERIC ones. The parent keys it by
 * question, so a new question always starts empty. The question text is plain text.
 */
export function QuestionForm({ question, disabled, isLast, onSubmit }: QuestionFormProps) {
  const [option, setOption] = useState<string | null>(null);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState<string | undefined>();
  const numeric = question.type === 'NUMERIC';
  const textId = `question-${question.questionId}`;

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled) return;
    if (numeric) {
      const problem = numericAnswerError(answer);
      setError(problem);
      if (problem) return;
      onSubmit({ questionId: question.questionId, action: 'ANSWER', answerText: answer.trim() });
      return;
    }
    if (option === null) {
      setError('Choose an answer, or skip this question.');
      return;
    }
    onSubmit({ questionId: question.questionId, action: 'ANSWER', selectedOptionId: option });
  };

  return (
    <form className={styles.questionCard} onSubmit={submit} noValidate>
      {numeric ? (
        <>
          <p id={textId} className={styles.questionText}>
            {question.text}
          </p>
          <TextInput
            label="Your answer"
            // The question itself, so the answer box is announced with what it answers.
            aria-describedby={textId}
            helperText="For example 12, -7, 0.25 or 1/2."
            value={answer}
            error={error}
            maxLength={MAX_ANSWER_LENGTH}
            autoComplete="off"
            inputMode="text"
            disabled={disabled}
            onChange={(event) => {
              setAnswer(event.target.value);
              setError(undefined);
            }}
          />
        </>
      ) : (
        <RadioGroup
          legend={<span className={styles.questionText}>{question.text}</span>}
          options={question.options.map((item) => ({ value: item.optionId, label: item.text }))}
          value={option}
          error={error}
          disabled={disabled}
          onChange={(value) => {
            setOption(value);
            setError(undefined);
          }}
        />
      )}
      <div className={styles.runnerActions}>
        <Button
          variant="secondary"
          leadingIcon={<SkipForward aria-hidden="true" />}
          disabled={disabled}
          onClick={() => {
            onSubmit({ questionId: question.questionId, action: 'SKIP' });
          }}
        >
          Skip question
        </Button>
        <Button type="submit" loading={disabled}>
          {isLast ? 'Submit answer and finish' : 'Submit answer'}
        </Button>
      </div>
    </form>
  );
}
