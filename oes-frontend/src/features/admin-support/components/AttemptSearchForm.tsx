import { type SyntheticEvent, useState } from 'react';
import { Clock } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { TextInput } from '@/components/inputs/TextInput';

import { checkId, idMessage } from '../support-model';

import styles from '../AdminSupport.module.css';

/** Opens one attempt's timeline directly from its ID. */
export function AttemptSearchForm({ onOpen }: { onOpen: (attemptId: string) => void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const checked = checkId(value);
    if ('problem' in checked) {
      setError(idMessage(checked.problem, 'attempt ID'));
      return;
    }
    setError(undefined);
    onOpen(checked.id);
  };

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-label="Search by attempt ID">
      <TextInput
        label="Attempt ID"
        placeholder="123e4567-e89b-12d3-a456-426614174000"
        autoComplete="off"
        spellCheck={false}
        maxLength={64}
        value={value}
        error={error}
        onChange={(event) => {
          setValue(event.target.value);
          setError(undefined);
        }}
      />
      <Button type="submit" leadingIcon={<Clock aria-hidden="true" />}>
        Open timeline
      </Button>
    </form>
  );
}
