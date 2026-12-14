import { type SyntheticEvent, useState } from 'react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { TextInput } from '@/components/inputs/TextInput';

import { RULES_CONTENT } from '../content/reattempt-rules-content';

import styles from '../ReattemptRules.module.css';

const COPY = RULES_CONTENT.scope;
const ALL = 'all';
const ONE = 'one';

export interface ScopePickerProps {
  /** The exam whose rules are shown; null is the Level 1 default for every exam. */
  examId: string | null;
  onChange: (examId: string | null) => void;
}

/**
 * Chooses between the default for all Level 1 exams and one exam's own rule. There is no admin
 * exam list service yet, so a single exam is entered by its ID (the page reads it from the URL).
 */
export function ScopePicker({ examId, onChange }: ScopePickerProps) {
  const [mode, setMode] = useState<string>(examId ? ONE : ALL);
  const [draft, setDraft] = useState(examId ?? '');
  const [error, setError] = useState<string | undefined>();

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = draft.trim();
    if (value === '') {
      setError(COPY.examRequired);
      return;
    }
    setError(undefined);
    onChange(value);
  };

  return (
    <Card as="section" aria-label={COPY.legend}>
      <form className={styles.scope} onSubmit={submit} noValidate>
        <RadioGroup
          legend={COPY.legend}
          orientation="horizontal"
          value={mode}
          options={[
            { value: ALL, label: COPY.all },
            { value: ONE, label: COPY.one },
          ]}
          onChange={(value) => {
            setMode(value);
            if (value === ALL) onChange(null);
          }}
        />
        {mode === ONE && (
          <>
            <TextInput
              label={COPY.examId}
              value={draft}
              error={error}
              helperText={COPY.examHelp}
              onChange={(event) => {
                setDraft(event.target.value);
                setError(undefined);
              }}
            />
            <div className={styles.actions}>
              <Button type="submit" variant="secondary">
                {COPY.show}
              </Button>
            </div>
          </>
        )}
      </form>
    </Card>
  );
}
