import { type SyntheticEvent, useId, useMemo, useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { DatePicker } from '@/components/inputs/DatePicker';
import { Select } from '@/components/inputs/Select';
import { Textarea } from '@/components/inputs/Textarea';
import { Modal } from '@/components/modals/Modal';
import { useRegistrationOptions } from '@/hooks/use-registration-queries';
import { useSubmitProfileChangeRequest } from '@/hooks/use-student-profile';
import { normalizeApiError } from '@/services/api/api-error';

import {
  type ChangeRequestErrors,
  type ChangeRequestField,
  type ChangeRequestForm,
  changeRequestFrom,
  EMPTY_CHANGE_REQUEST,
  MAX_NOTE_LENGTH,
  submitErrorsFrom,
  validateChangeRequest,
} from '../change-request-model';

import styles from '../StudentProfile.module.css';

export interface ChangeRequestDialogProps {
  onClose: () => void;
  /** Called once the backend has accepted the request. */
  onSubmitted: () => void;
}

/**
 * Asks an administrator to correct the date of birth, grade and/or school. Only the fields the
 * student fills in are sent. The grade and school lists come from the backend's registration
 * options; the backend checks every value and decides.
 */
export function ChangeRequestDialog({ onClose, onSubmitted }: ChangeRequestDialogProps) {
  const formId = useId();
  const submit = useSubmitProfileChangeRequest();
  const options = useRegistrationOptions();
  const [form, setForm] = useState<ChangeRequestForm>(EMPTY_CHANGE_REQUEST);
  const [errors, setErrors] = useState<ChangeRequestErrors>({});

  const gradeOptions = useMemo(
    () =>
      (options.data?.grades ?? []).map((grade) => ({
        value: String(grade.value),
        label: grade.label,
      })),
    [options.data],
  );
  const schoolOptions = useMemo(
    () =>
      (options.data?.schools ?? []).map((school) => ({
        value: school.id,
        label: school.city ? `${school.name}, ${school.city}` : school.name,
      })),
    [options.data],
  );

  const set = <K extends ChangeRequestField>(field: K, value: ChangeRequestForm[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined, form: undefined }));
  };

  const send = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submit.isPending) return;
    const found = validateChangeRequest(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    submit.mutate(changeRequestFrom(form), {
      onSuccess: onSubmitted,
      onError: (failure) => {
        setErrors(submitErrorsFrom(normalizeApiError(failure)));
      },
    });
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={submit.isPending}
      title="Request a correction"
      description="Fill in only the details that are wrong. An administrator reviews the request; your profile changes only if it is approved."
      footer={
        <>
          <Button variant="secondary" disabled={submit.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={submit.isPending}>
            Send request
          </Button>
        </>
      }
    >
      {errors.form && (
        <Alert status="error" title="Request not sent">
          {errors.form}
        </Alert>
      )}
      <form id={formId} className={styles.form} onSubmit={send} noValidate>
        <DatePicker
          label="Correct date of birth"
          value={form.dateOfBirth}
          error={errors.dateOfBirth}
          onChange={(value) => {
            set('dateOfBirth', value);
          }}
        />
        {options.isError && (
          <Alert status="warning" title="Grades and schools could not be loaded">
            You can still ask for a date of birth correction, or close this window and try again
            later.
          </Alert>
        )}
        <Select
          label="Correct grade"
          options={gradeOptions}
          value={form.grade}
          placeholder="No change"
          clearable
          disabled={!options.data}
          error={errors.grade}
          onChange={(value) => {
            set('grade', value);
          }}
        />
        <Select
          label="Correct school"
          options={schoolOptions}
          value={form.schoolId}
          placeholder="No change"
          clearable
          searchable
          disabled={!options.data}
          emptyText="No schools are available."
          error={errors.schoolId}
          onChange={(value) => {
            set('schoolId', value);
          }}
        />
        <Textarea
          label="Note for the administrator"
          helperText="Optional. Explain what is wrong, for example which document shows the right value."
          maxLength={MAX_NOTE_LENGTH}
          showCounter
          value={form.note}
          error={errors.note}
          onChange={(event) => {
            set('note', event.target.value);
          }}
        />
      </form>
    </Modal>
  );
}
