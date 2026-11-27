import { type RefObject, useCallback, useMemo, useRef, useState } from 'react';
import { SearchCheck } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { DatePicker } from '@/components/inputs/DatePicker';
import { Select } from '@/components/inputs/Select';
import { useForm } from '@/hooks/use-form';
import { type EligibilityCheckRequest, type EligibilityFormOptions } from '@/types/public-site';
import { todayIso } from '@/utils/date';

import {
  buildValidation,
  type DateTextIssue,
  dateTextIssueMessage,
  type EligibilityFormValues,
  EMPTY_ELIGIBILITY_FORM,
  getDateTextIssue,
  toCheckRequest,
  toOptions,
} from './eligibility-form-model';

import styles from './EligibilityChecker.module.css';

export interface EligibilityFormProps {
  options: EligibilityFormOptions;
  formRef: RefObject<HTMLFormElement | null>;
  hasResult: boolean;
  onCheck: (request: EligibilityCheckRequest) => Promise<unknown>;
  /** Called when the visitor edits a field, so an earlier result can be marked out of date. */
  onEdit: () => void;
}

const DOB_FIELD = 'dateOfBirth';

/** Date of birth, grade and (when rules are exam-specific) exam. Inputs only; no eligibility logic. */
export function EligibilityForm({
  options,
  formRef,
  hasResult,
  onCheck,
  onEdit,
}: EligibilityFormProps) {
  const { examSpecific } = options;
  // Typed text the date picker could not commit. A ref so submit-time validation sees it at once.
  const dateIssueRef = useRef<DateTextIssue>(null);
  const [dateIssue, setDateIssue] = useState<DateTextIssue>(null);
  const today = useMemo(() => todayIso(), []);
  const gradeOptions = useMemo(() => toOptions(options.grades), [options.grades]);
  const examOptions = useMemo(() => toOptions(options.exams), [options.exams]);

  const form = useForm<EligibilityFormValues>({
    initialValues: EMPTY_ELIGIBILITY_FORM,
    validate: buildValidation(examSpecific),
    validateForm: () => {
      const message = dateTextIssueMessage(dateIssueRef.current);
      return message ? { dateOfBirth: message } : {};
    },
    onSubmit: async (values) => {
      const request = toCheckRequest(values, examSpecific);
      if (request) await onCheck(request);
    },
  });

  const syncDateIssue = useCallback((text: string) => {
    const issue = getDateTextIssue(text);
    dateIssueRef.current = issue;
    setDateIssue(issue);
  }, []);

  const dob = form.getFieldProps('dateOfBirth');
  const grade = form.getFieldProps('gradeId');
  const exam = form.getFieldProps('examId');
  const edit =
    <T,>(onChange: (value: T) => void) =>
    (value: T) => {
      onChange(value);
      onEdit();
    };

  const noExams = examSpecific && options.exams.length === 0;

  return (
    <form
      ref={formRef}
      noValidate
      aria-label="Eligibility details"
      className={styles.form}
      onSubmit={(event) => {
        const input = event.currentTarget.elements.namedItem(DOB_FIELD);
        if (input instanceof HTMLInputElement) syncDateIssue(input.value);
        void form.handleSubmit(event);
      }}
    >
      <DatePicker
        label="Date of birth"
        name={DOB_FIELD}
        value={dob.value}
        max={today}
        required
        error={dateTextIssueMessage(dateIssue) ?? dob.error}
        onChange={(value) => {
          // The picker only commits real, in-range dates, so the typed text is fine again.
          syncDateIssue('');
          edit(dob.onChange)(value);
        }}
        onBlur={(event) => {
          syncDateIssue(event.target.value);
          dob.onBlur();
        }}
      />
      <Select
        label="Current grade"
        name="gradeId"
        options={gradeOptions}
        value={grade.value}
        placeholder="Select your grade"
        required
        error={grade.error}
        emptyText="No grades are available."
        onChange={edit(grade.onChange)}
        onBlur={grade.onBlur}
      />
      {examSpecific && (
        <Select
          label="Exam"
          name="examId"
          options={examOptions}
          value={exam.value}
          placeholder="Select an exam"
          helperText="Eligibility can differ between exams."
          required
          error={exam.error}
          disabled={noExams}
          emptyText="No exams are open for checks right now."
          onChange={edit(exam.onChange)}
          onBlur={exam.onBlur}
        />
      )}
      <p className={styles.formNote}>
        Fields marked <span aria-hidden="true">*</span>
        <span className="srOnly">with an asterisk</span> are required.
      </p>
      <Button
        type="submit"
        size="lg"
        fullWidth
        loading={form.isSubmitting}
        disabled={noExams}
        leadingIcon={<SearchCheck aria-hidden="true" />}
      >
        {hasResult ? 'Check again' : 'Check eligibility'}
      </Button>
    </form>
  );
}
