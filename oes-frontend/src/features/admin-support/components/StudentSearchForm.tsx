import { type SyntheticEvent, useState } from 'react';
import { Search } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { TextInput } from '@/components/inputs/TextInput';

import { checkId, idMessage } from '../support-model';

import styles from '../AdminSupport.module.css';

/** Looks up a student by ID. The ID is checked here before any request is made. */
export function StudentSearchForm({
  initialValue = '',
  loading,
  onSearch,
}: {
  initialValue?: string;
  loading: boolean;
  onSearch: (studentId: string) => void;
}) {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | undefined>(undefined);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const checked = checkId(value);
    if ('problem' in checked) {
      setError(idMessage(checked.problem, 'student ID'));
      return;
    }
    setError(undefined);
    onSearch(checked.id);
  };

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-label="Search by student ID">
      <TextInput
        label="Student ID"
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
      <Button type="submit" loading={loading} leadingIcon={<Search aria-hidden="true" />}>
        Find attempts
      </Button>
    </form>
  );
}
