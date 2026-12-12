import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { DatePicker } from '@/components/inputs/DatePicker';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useGrantEligibility } from '@/hooks/use-level-eligibility';
import { useNotify } from '@/hooks/use-notify';
import { useStudents } from '@/hooks/use-student-admin-queries';
import { GRANT_REASON_MAX } from '@/types/level-eligibility';
import { type StudentListQuery } from '@/types/students';

import {
  describeEligibilityFailure,
  type EligibilityFailure,
  type GrantErrors,
  type GrantValues,
  initialGrant,
  looksLikeStudentId,
  toGrantInput,
  validateGrant,
} from '../eligibility-model';

import styles from '../LevelEligibility.module.css';

const todayIso = () => new Date().toISOString().slice(0, 10);

/** The students list query for a typed term: an email when it has an "@", otherwise a name. */
function searchQuery(term: string): StudentListQuery {
  const byEmail = term.includes('@');
  return {
    name: byEmail ? '' : term,
    email: byEmail ? term : '',
    mobile: '',
    schoolId: null,
    category: null,
    grade: null,
    status: null,
    page: 1,
    pageSize: 5,
    sort: { field: 'name', direction: 'asc' },
  };
}

/**
 * Grants an exceptional eligibility. The student is found by name or email (or an id pasted
 * as it is), the reason is mandatory and audited, and the expiry is optional (the default is
 * the exam's end). The server checks the category and refuses a student who is already eligible.
 */
export function GrantDialog({
  examId,
  onChanged,
  onClose,
}: {
  examId: string;
  /** Called when a failure makes the list out of date. */
  onChanged: () => void;
  onClose: () => void;
}) {
  const grant = useGrantEligibility(examId);
  const notify = useNotify();
  const [values, setValues] = useState<GrantValues>(initialGrant);
  const [search, setSearch] = useState('');
  const [errors, setErrors] = useState<GrantErrors>({});
  const [failure, setFailure] = useState<EligibilityFailure | null>(null);
  const term = useDebouncedValue(search).trim();
  const pasted = looksLikeStudentId(search);
  const students = useStudents(searchQuery(term));
  const searching = term.length >= 2 && !looksLikeStudentId(term);
  const matches = useMemo(
    () => (searching ? (students.data?.items ?? []) : []),
    [searching, students.data],
  );

  const change = (patch: Partial<GrantValues>) => {
    setValues((current) => ({ ...current, ...patch }));
    setErrors({});
  };

  const submit = () => {
    if (grant.isPending) return;
    const problems = validateGrant(values);
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    setFailure(null);
    grant.mutate(toGrantInput(values), {
      onSuccess: () => {
        notify.success('The student is now eligible for this exam.', {
          title: 'Eligibility granted',
        });
        onClose();
      },
      onError: (failed) => {
        const described = describeEligibilityFailure(failed, 'grant');
        setFailure(described);
        if (described.reload) onChanged();
      },
    });
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={grant.isPending}
      title="Grant exceptional eligibility"
      description="Use this for a student who did not qualify through the previous level but should take this exam. The reason is recorded in the audit log."
      footer={
        <>
          <Button variant="secondary" disabled={grant.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={grant.isPending} onClick={submit}>
            Grant eligibility
          </Button>
        </>
      }
    >
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
        </Alert>
      )}
      <div className={styles.column}>
        <TextInput
          label="Find the student"
          type="search"
          placeholder="Name, email or student id"
          prefix={<Search aria-hidden="true" />}
          autoComplete="off"
          maxLength={100}
          value={search}
          error={errors.studentId}
          onChange={(event) => {
            const next = event.target.value;
            setSearch(next);
            change({ studentId: looksLikeStudentId(next) ? next.trim() : '' });
          }}
        />
        {pasted && <p className={styles.muted}>The student id was entered directly.</p>}
        {searching && students.isError && (
          <p className={styles.muted} role="status">
            Students could not be searched. Paste the student id instead.
          </p>
        )}
        {searching && !students.isError && !students.isPending && matches.length === 0 && (
          <p className={styles.muted} role="status">
            No student matches “{term}”.
          </p>
        )}
        {matches.length > 0 && (
          <RadioGroup
            legend="Matching students"
            name="grant-student"
            options={matches.map((student) => ({
              value: student.id,
              label: `${student.name} — ${student.email}`,
            }))}
            value={values.studentId === '' ? null : values.studentId}
            onChange={(studentId) => {
              change({ studentId });
            }}
          />
        )}
        <Textarea
          label="Reason"
          required
          showCounter
          maxLength={GRANT_REASON_MAX}
          value={values.reason}
          error={errors.reason}
          onChange={(event) => {
            change({ reason: event.target.value });
          }}
        />
        <DatePicker
          label="Expires on (optional)"
          value={values.expiryDate}
          min={todayIso()}
          helperText="Leave empty to use the end of the exam."
          error={errors.expiryDate}
          onChange={(expiryDate) => {
            change({ expiryDate });
          }}
        />
      </div>
    </Modal>
  );
}
