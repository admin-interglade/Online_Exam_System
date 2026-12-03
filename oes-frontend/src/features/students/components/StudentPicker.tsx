import { useState } from 'react';
import { Search } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Fieldset } from '@/components/forms/Fieldset';
import { TextInput } from '@/components/inputs/TextInput';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useStudents } from '@/hooks/use-student-admin-queries';
import { type StudentSummary } from '@/types/students';

import { shortId, STATUS_LABELS } from '../labels';
import { DEFAULT_QUERY } from '../list-model';

import styles from '../Students.module.css';

export interface StudentPickerProps {
  legend: string;
  selected: StudentSummary | null;
  /** Ids that cannot be chosen (e.g. the other side of a merge). */
  excludeIds: readonly string[];
  onSelect: (student: StudentSummary | null) => void;
  disabled?: boolean;
}

/** Finds a student by name or email (debounced) and picks one. */
export function StudentPicker({
  legend,
  selected,
  excludeIds,
  onSelect,
  disabled,
}: StudentPickerProps) {
  const [text, setText] = useState('');
  const term = useDebouncedValue(text.trim());
  const byEmail = term.includes('@');
  const results = useStudents({
    ...DEFAULT_QUERY,
    name: byEmail ? '' : term,
    email: byEmail ? term : '',
    pageSize: 10,
  });
  const searching = term.length >= 2;

  return (
    <Fieldset legend={legend} disabled={disabled}>
      {selected ? (
        <div className={styles.inline}>
          <span className={styles.stack}>
            <span className={styles.name}>{selected.name}</span>
            <span className={styles.muted}>
              {selected.email} · {selected.mobile} ·{' '}
              {selected.school?.name ?? selected.schoolNameOther ?? 'No school'} ·{' '}
              {STATUS_LABELS[selected.status]} · ID {shortId(selected.id)}
            </span>
          </span>
          <Button
            variant="tertiary"
            size="sm"
            onClick={() => {
              onSelect(null);
            }}
          >
            Change
          </Button>
        </div>
      ) : (
        <>
          <TextInput
            label="Name or email"
            type="search"
            prefix={<Search aria-hidden="true" />}
            value={text}
            helperText="Type at least 2 characters."
            onChange={(event) => {
              setText(event.target.value);
            }}
          />
          {searching &&
            (results.isPending ? (
              <Skeleton height="var(--size-control-lg)" />
            ) : results.isError ? (
              <p className={styles.muted} role="alert">
                Students could not be searched. Try again.
              </p>
            ) : (
              <ul className={styles.results} aria-label={`${legend}: matches`}>
                {results.data.items
                  .filter((student) => !excludeIds.includes(student.id))
                  .map((student) => (
                    <li key={student.id} className={styles.inline}>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={student.status === 'MERGED'}
                        onClick={() => {
                          onSelect(student);
                        }}
                      >
                        Choose
                      </Button>
                      <span>
                        {student.name} · {student.email}
                        {student.status === 'MERGED' ? ' (already merged)' : ''}
                      </span>
                    </li>
                  ))}
                {results.data.items.length === 0 && (
                  <li className={styles.muted}>No students match.</li>
                )}
              </ul>
            ))}
        </>
      )}
    </Fieldset>
  );
}
