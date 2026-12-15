import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { Select } from '@/components/inputs/Select';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { useNotify } from '@/hooks/use-notify';
import { useUpdateQuestion } from '@/hooks/use-question-bank-queries';
import { type CodedRef, type Difficulty, type QuestionDetail } from '@/types/question-bank';

import {
  checkValues,
  describeSaveFailure,
  type EditErrors,
  type EditValues,
  LIMITS,
  toUpdate,
  toValues,
} from '../edit-model';
import { DIFFICULTY_LABEL } from '../labels';

import styles from '../QuestionBank.module.css';

const DIFFICULTIES: readonly Difficulty[] = ['EASY', 'MEDIUM', 'HARD'];

export interface QuestionEditFormProps {
  question: QuestionDetail;
  levels: readonly CodedRef[];
  onReload: () => void;
}

/** Corrects a question before approval. The answer key is fixed (re-import to change it). */
export function QuestionEditForm({ question, levels, onReload }: QuestionEditFormProps) {
  const notify = useNotify();
  const save = useUpdateQuestion(question.id);
  const [values, setValues] = useState<EditValues>(() => toValues(question));
  const [errors, setErrors] = useState<EditErrors>({});
  const [failure, setFailure] = useState<ReturnType<typeof describeSaveFailure> | null>(null);
  const set = (changes: Partial<EditValues>) => {
    setValues((current) => ({ ...current, ...changes }));
  };
  const update = toUpdate(question, values);

  const submit = async () => {
    const problems = checkValues(values);
    setErrors(problems);
    if (Object.keys(problems).length > 0 || !update) return;
    setFailure(null);
    try {
      const saved = await save.mutateAsync(update);
      setValues(toValues(saved));
      notify.success('The question was saved.', { title: 'Saved' });
    } catch (error) {
      setFailure(describeSaveFailure(error));
    }
  };

  return (
    <Card
      title="Correct the question"
      description="Fix mistakes before approving. Approved questions can no longer be edited."
    >
      <form
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Textarea
          label="Question text"
          required
          maxLength={LIMITS.stem}
          value={values.stem}
          error={errors.stem}
          onChange={(event) => {
            set({ stem: event.target.value });
          }}
        />
        <Textarea
          label="Explanation"
          maxLength={LIMITS.explanation}
          value={values.explanation}
          error={errors.explanation}
          onChange={(event) => {
            set({ explanation: event.target.value });
          }}
        />
        <div className={styles.fields}>
          <Select
            label="Difficulty"
            options={DIFFICULTIES.map((item) => ({ value: item, label: DIFFICULTY_LABEL[item] }))}
            value={values.difficulty}
            onChange={(value) => {
              if (value) set({ difficulty: value as Difficulty });
            }}
          />
          <Select
            label="Level"
            options={levels
              .filter((level) => level.isActive || level.id === values.examLevelId)
              .map((level) => ({ value: level.id, label: level.name }))}
            value={values.examLevelId}
            placeholder="Any level"
            clearable
            onChange={(value) => {
              set({ examLevelId: value });
            }}
          />
          <TextInput
            label="Topic"
            maxLength={LIMITS.topic}
            value={values.topic}
            error={errors.topic}
            helperText="Template sections can draw questions by topic."
            onChange={(event) => {
              set({ topic: event.target.value });
            }}
          />
          <TextInput
            label="Marks"
            inputMode="decimal"
            value={values.marks}
            error={errors.marks}
            onChange={(event) => {
              set({ marks: event.target.value });
            }}
          />
        </div>
        {failure && (
          <Alert
            status="error"
            title={failure.title}
            action={
              failure.reload ? (
                <Button variant="link" onClick={onReload}>
                  Reload
                </Button>
              ) : undefined
            }
          >
            {failure.message}
          </Alert>
        )}
        <div className={styles.actions}>
          <Button type="submit" loading={save.isPending} disabled={!update}>
            Save changes
          </Button>
        </div>
      </form>
    </Card>
  );
}
