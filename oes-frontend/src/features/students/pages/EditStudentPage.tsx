import { useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { Save } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog';
import { DatePicker } from '@/components/inputs/DatePicker';
import { Select } from '@/components/inputs/Select';
import { Textarea } from '@/components/inputs/Textarea';
import { Skeleton } from '@/components/loaders/Skeleton';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useForm } from '@/hooks/use-form';
import { useSchoolChoices } from '@/hooks/use-school-admin-queries';
import { useStudent, useUpdateStudent } from '@/hooks/use-student-admin-queries';
import { useUnsavedChangesWarning } from '@/hooks/use-unsaved-changes-warning';
import { normalizeApiError } from '@/services/api/api-error';
import { type School } from '@/types/schools';
import {
  type StudentDetail,
  type UpdateStudentRequest,
  type UpdateStudentResult,
} from '@/types/students';
import { required } from '@/utils/validators';

import { actionFailure } from '../errors';
import { FIELD_LABELS, formatDate } from '../labels';
import { STUDENT_PATHS } from '../paths';

import styles from '../Students.module.css';

type EditValues = {
  dateOfBirth: string | null;
  grade: string | null;
  schoolId: string | null;
  reason: string;
};

const todayIso = () => new Date().toISOString().slice(0, 10);

/** Correct a student's date of birth, grade or school, with a reason. */
export function EditStudentPage() {
  const { studentId = '' } = useParams();
  const student = useStudent(studentId);
  const schools = useSchoolChoices();
  if (student.isPending || schools.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (student.isError || schools.isError) {
    const kind = student.isError ? normalizeApiError(student.error).kind : 'server';
    return (
      <ErrorState
        title={kind === 'notFound' ? 'Student not found' : 'The form could not be loaded'}
        onRetry={
          kind === 'notFound'
            ? undefined
            : () => {
                void student.refetch();
                void schools.refetch();
              }
        }
      />
    );
  }
  if (!student.data.allowedActions.includes('EDIT')) {
    return (
      <Alert status="info" title="This profile cannot be edited">
        Merged accounts keep their data as it was.{' '}
        <Link to={STUDENT_PATHS.detail(studentId)}>Back to the student</Link>
      </Alert>
    );
  }
  return <EditForm key={student.data.id} student={student.data} schools={schools.data} />;
}

function EditForm({ student, schools }: { student: StudentDetail; schools: School[] }) {
  const location = useLocation();
  const returnState: unknown = location.state;
  const update = useUpdateStudent(student.id);
  const [pending, setPending] = useState<UpdateStudentRequest | null>(null);
  const [result, setResult] = useState<UpdateStudentResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const schoolOptions = useMemo(
    () =>
      schools
        .filter((school) => school.status === 'ACTIVE' || school.id === student.school?.id)
        .map((school) => ({ value: school.id, label: `${school.name} (${school.code})` })),
    [schools, student.school],
  );
  const initial: EditValues = {
    dateOfBirth: student.dateOfBirth,
    grade: String(student.grade),
    schoolId: student.school?.id ?? null,
    reason: '',
  };

  const form = useForm<EditValues>({
    initialValues: initial,
    validate: {
      dateOfBirth: [required('Enter the date of birth.')],
      grade: [required('Choose the grade.')],
      reason: [
        required('Give the reason for this correction.'),
        (value) => (value.trim().length < 5 ? 'Use at least 5 characters.' : undefined),
      ],
    },
    validateForm: (values) => {
      const changed =
        values.dateOfBirth !== initial.dateOfBirth ||
        values.grade !== initial.grade ||
        values.schoolId !== initial.schoolId;
      return changed ? {} : { grade: 'Change the date of birth, grade or school first.' };
    },
    onSubmit: (values) => {
      // Confirm first; the request is sent from the dialog.
      setFailure(null);
      setPending({
        ...(values.dateOfBirth !== initial.dateOfBirth && values.dateOfBirth
          ? { dateOfBirth: values.dateOfBirth }
          : {}),
        ...(values.grade !== initial.grade && values.grade ? { grade: Number(values.grade) } : {}),
        ...(values.schoolId !== initial.schoolId && values.schoolId
          ? { schoolId: values.schoolId }
          : {}),
        reason: values.reason.trim(),
      });
    },
  });
  const blocker = useUnsavedChangesWarning(form.isDirty && result === null && !update.isPending);
  const dob = form.getFieldProps('dateOfBirth');
  const grade = form.getFieldProps('grade');
  const school = form.getFieldProps('schoolId');

  const changeList = pending
    ? (['dateOfBirth', 'grade', 'schoolId'] as const).filter(
        (field) => pending[field] !== undefined,
      )
    : [];

  return (
    <div className={styles.page}>
      <PageHeader
        title={`Edit ${student.name}`}
        description="Correct the date of birth, grade or school. The category is recalculated by the backend when the date of birth or grade changes."
        breadcrumbs={
          <Link to={STUDENT_PATHS.detail(student.id)} state={returnState}>
            Back to the student
          </Link>
        }
      />
      {result && (
        <Alert
          status="success"
          title="Profile updated"
          action={
            <Link to={STUDENT_PATHS.detail(student.id)} state={returnState}>
              View student
            </Link>
          }
        >
          Changed:{' '}
          {result.updatedFields.map((field) => FIELD_LABELS[field].toLowerCase()).join(', ')}.{' '}
          {result.categoryRecalculated
            ? `Category recalculated: ${result.categoryBefore.name ?? 'awaiting review'} → ${result.categoryAfter.name ?? 'awaiting review (no single category matches)'}.`
            : 'The category did not need recalculating.'}
        </Alert>
      )}
      <form
        noValidate
        aria-label="Edit student profile"
        className={styles.form}
        onSubmit={(event) => void form.handleSubmit(event)}
      >
        <Card>
          <div className={styles.fields}>
            <DatePicker
              label="Date of birth"
              required
              max={todayIso()}
              value={dob.value}
              onChange={dob.onChange}
              onBlur={dob.onBlur}
              error={dob.error}
              helperText={`Currently ${formatDate(student.dateOfBirth)}.`}
            />
            <Select
              label="Grade"
              required
              options={Array.from({ length: 12 }, (_, index) => ({
                value: String(index + 1),
                label: `Grade ${String(index + 1)}`,
              }))}
              {...grade}
            />
            <Select
              label="School"
              searchable
              options={schoolOptions}
              placeholder={
                student.schoolNameOther
                  ? `${student.schoolNameOther} (not listed)`
                  : 'Choose a school'
              }
              helperText="Only active schools can be chosen."
              className={styles.full}
              {...school}
            />
            <Textarea
              label="Reason for the correction"
              required
              rows={3}
              maxLength={500}
              className={styles.full}
              helperText="Recorded in the student's audit history."
              {...form.getInputProps('reason')}
            />
          </div>
        </Card>
        {failure && (
          <Alert status="error" title="Profile not updated">
            {failure} Your changes are still in the form.
          </Alert>
        )}
        <div className={styles.actions}>
          <Link to={STUDENT_PATHS.detail(student.id)} state={returnState}>
            Cancel
          </Link>
          <Button
            type="submit"
            size="lg"
            loading={update.isPending}
            leadingIcon={<Save aria-hidden="true" />}
          >
            Save changes
          </Button>
        </div>
      </form>
      <ConfirmDialog
        open={pending !== null}
        title={`Save changes to ${student.name}?`}
        description={`Changing: ${changeList.map((field) => FIELD_LABELS[field].toLowerCase()).join(', ')}. ${
          changeList.some((field) => field !== 'schoolId')
            ? 'The category will be recalculated and may change.'
            : ''
        }`}
        confirmLabel="Save changes"
        onCancel={() => {
          setPending(null);
        }}
        onConfirm={async () => {
          if (!pending) return;
          const saved = await update.mutateAsync(pending);
          setResult(saved);
          setPending(null);
          form.reset({
            dateOfBirth: saved.student.dateOfBirth,
            grade: String(saved.student.grade),
            schoolId: saved.student.school?.id ?? null,
            reason: '',
          });
        }}
        onError={(error) => {
          setPending(null);
          const apiError = normalizeApiError(error);
          for (const { field, issue } of apiError.fieldErrors) {
            if (
              field === 'dateOfBirth' ||
              field === 'grade' ||
              field === 'schoolId' ||
              field === 'reason'
            ) {
              form.setFieldError(field, issue);
            }
          }
          setFailure(actionFailure(error));
        }}
      />
      <UnsavedChangesDialog blocker={blocker} />
    </div>
  );
}
