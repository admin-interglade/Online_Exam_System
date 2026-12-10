import { type SyntheticEvent, useId, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { Skeleton } from '@/components/loaders/Skeleton';
import {
  useCreateExamEvent,
  useExamEvent,
  useRefreshEvent,
  useSchedulingOptions,
  useUpdateExamEvent,
} from '@/hooks/use-exam-scheduling';
import { useUsableTemplateVersions } from '@/hooks/use-exam-template-queries';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';
import { type ExamEventDetail, type SchedulingOptions } from '@/types/exam-scheduling';

import { EXAM_SCHEDULING_PATHS } from '../access';
import { FailureAlert } from '../components/FailureAlert';
import { ScheduleDialog } from '../components/ScheduleDialog';
import {
  ALLOCATION_LABEL,
  describeSchedulingFailure,
  type EventField,
  eventFieldErrorsFrom,
  type EventForm,
  eventFormFrom,
  eventInputFrom,
  type FieldErrors,
  NAME_MAX,
  type SchedulingFailure,
  validateEventForm,
} from '../scheduling-model';

import styles from '../ExamScheduling.module.css';

/** Create a draft event, or edit one. A scheduled event can only be renamed here. */
export function EventFormPage() {
  const eventId = useParams().eventId ?? '';
  const editing = eventId !== '';
  const options = useSchedulingOptions();
  const event = useExamEvent(eventId, editing);

  const back = (
    <Link
      to={editing ? EXAM_SCHEDULING_PATHS.detail(eventId) : EXAM_SCHEDULING_PATHS.list}
      className={styles.back}
    >
      <ArrowLeft aria-hidden="true" /> {editing ? 'Back to the event' : 'Back to exam events'}
    </Link>
  );
  const title = editing ? 'Edit exam event' : 'Create exam event';

  if (options.isError || event.isError) {
    const failed = options.isError ? options : event;
    const kind = failed.error?.kind;
    return (
      <div className={styles.page}>
        {back}
        <PageHeader title={title} />
        <ErrorState
          title={kind === 'notFound' ? 'Exam event not found' : "We couldn't load this form"}
          message={
            kind === 'forbidden'
              ? 'You do not have permission to change exam events.'
              : kind === 'notFound'
                ? 'This event does not exist, or it is not available to you.'
                : 'Check your connection and try again.'
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void failed.refetch()
          }
          retrying={failed.isFetching}
        />
      </div>
    );
  }
  if (options.isPending || (editing && event.isPending)) {
    return (
      <div className={styles.page}>
        {back}
        <PageHeader title={title} />
        <Skeleton height="var(--size-dashboard-card-min)" />
      </div>
    );
  }
  return (
    <div className={styles.page}>
      {back}
      <PageHeader
        title={title}
        description={`Dates and times are in ${options.data.timeZone}. The exam's duration and marks come from its template.`}
      />
      <EventFormBody event={event.data ?? null} options={options.data} />
    </div>
  );
}

function EventFormBody({
  event,
  options,
}: {
  event: ExamEventDetail | null;
  options: SchedulingOptions;
}) {
  const { timeZone } = options;
  const navigate = useNavigate();
  const notify = useNotify();
  const formId = useId();
  const create = useCreateExamEvent();
  const update = useUpdateExamEvent(event?.id ?? '');
  const refresh = useRefreshEvent();
  const initial = useMemo(() => eventFormFrom(event, timeZone), [event, timeZone]);
  const [form, setForm] = useState<EventForm>(initial);
  const [errors, setErrors] = useState<FieldErrors<EventField>>({});
  const [failure, setFailure] = useState<SchedulingFailure | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [scheduling, setScheduling] = useState(false);
  const templates = useUsableTemplateVersions(form.categoryId, form.examLevelId);
  const pending = create.isPending || update.isPending;

  const draft = event === null || event.phase === 'DRAFT';
  const finished = event !== null && ['CANCELLED', 'COMPLETED'].includes(event.phase);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);

  const set = <K extends EventField>(field: K, value: EventForm[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };
  const setKeepingTemplate = (changes: Partial<EventForm>) => {
    // A template belongs to one category and level: a different one needs a new choice.
    setForm((current) => ({ ...current, ...changes, templateVersionId: null }));
    setErrors((current) => ({
      ...current,
      categoryId: undefined,
      examLevelId: undefined,
      templateVersionId: undefined,
    }));
  };

  const templateOptions = [
    ...(templates.data ?? []).map((item) => ({
      value: item.versionId,
      label: `${item.name} · Version ${String(item.version)} (${String(item.totalQuestions)} questions, ${String(item.durationMinutes)} min)`,
    })),
    ...(event?.templateVersion &&
    form.templateVersionId === event.templateVersion.versionId &&
    !templates.data?.some((item) => item.versionId === event.templateVersion?.versionId)
      ? [
          {
            value: event.templateVersion.versionId,
            label: `${event.templateVersion.name} · Version ${String(event.templateVersion.version)}`,
          },
        ]
      : []),
  ];

  const fail = (error: unknown) => {
    const apiError = normalizeApiError(error);
    const described =
      apiError.code === 'RESCHEDULE_CONFLICTS_WITH_SLOTS'
        ? {
            title: 'Slots would leave the new window',
            message:
              'Some slots would fall outside the new exam window. Change the dates, or edit those slots first.',
            reload: false,
          }
        : describeSchedulingFailure(apiError, 'save');
    setErrors(eventFieldErrorsFrom(apiError));
    setFailure(described);
    setIssues(
      apiError.code === 'RESCHEDULE_CONFLICTS_WITH_SLOTS'
        ? apiError.fieldErrors
            .filter((item) => item.field.startsWith('slots.'))
            .map((item) => item.issue)
        : [],
    );
    if (event && described.reload) void refresh(event.id);
  };

  const submit = (submitEvent: SyntheticEvent<HTMLFormElement>) => {
    submitEvent.preventDefault();
    if (pending || finished) return;
    const found = draft
      ? validateEventForm(form, timeZone)
      : form.name.trim() === ''
        ? { name: 'Enter the event name.' }
        : {};
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure(null);
    setIssues([]);
    if (event === null) {
      create.mutate(eventInputFrom(form, timeZone), {
        onSuccess: ({ id }) => {
          notify.success('The draft was saved. Add slots, then schedule it.', {
            title: 'Exam event saved',
          });
          void navigate(EXAM_SCHEDULING_PATHS.detail(id));
        },
        onError: fail,
      });
      return;
    }
    update.mutate(
      {
        input: draft ? eventInputFrom(form, timeZone) : { name: form.name.trim() },
        expectedUpdatedAt: event.updatedAt,
      },
      {
        onSuccess: () => {
          notify.success('The changes were saved.', { title: 'Exam event saved' });
          void navigate(EXAM_SCHEDULING_PATHS.detail(event.id));
        },
        onError: fail,
      },
    );
  };

  return (
    <Card as="section" title="Event details">
      {failure && <FailureAlert failure={failure} issues={issues} />}
      {finished && (
        <Alert status="info" title="This event can no longer be changed">
          Cancelled and completed events are kept as they are.
        </Alert>
      )}
      {event && !draft && !finished && (
        <Alert status="info" title="This event is scheduled">
          You can rename it here. To change its dates or deadline use Reschedule on the event page.
        </Alert>
      )}
      <form id={formId} className={styles.form} onSubmit={submit} noValidate>
        <TextInput
          label="Event name"
          required
          maxLength={NAME_MAX}
          value={form.name}
          error={errors.name}
          disabled={finished}
          onChange={(input) => {
            set('name', input.target.value);
          }}
        />
        <div className={styles.pair}>
          <Select
            label="Category"
            required
            options={options.categories.map((item) => ({ value: item.id, label: item.name }))}
            value={form.categoryId}
            placeholder="Choose a category"
            error={errors.categoryId}
            disabled={!draft}
            onChange={(value) => {
              setKeepingTemplate({ categoryId: value });
            }}
          />
          <Select
            label="Level"
            required
            options={options.levels.map((item) => ({ value: item.id, label: item.name }))}
            value={form.examLevelId}
            placeholder="Choose a level"
            error={errors.examLevelId}
            disabled={!draft}
            onChange={(value) => {
              setKeepingTemplate({ examLevelId: value });
            }}
          />
        </div>
        <Select
          label="Exam template"
          required
          options={templateOptions}
          value={form.templateVersionId}
          placeholder={
            form.categoryId && form.examLevelId
              ? templates.isPending
                ? 'Loading templates…'
                : 'Choose a template'
              : 'Choose a category and level first'
          }
          helperText={
            templates.isError
              ? 'Templates could not be loaded. Change the category or level to try again.'
              : form.categoryId && form.examLevelId && templates.data?.length === 0
                ? 'No published actual template exists for this category and level.'
                : 'Only published, actual templates of this category and level are listed.'
          }
          error={errors.templateVersionId}
          disabled={!draft || !form.categoryId || !form.examLevelId}
          onChange={(value) => {
            set('templateVersionId', value);
          }}
        />
        <div className={styles.pair}>
          <TextInput
            label="Exam starts"
            type="datetime-local"
            required
            value={form.startsAt}
            error={errors.startsAt}
            disabled={!draft}
            onChange={(input) => {
              set('startsAt', input.target.value);
            }}
          />
          <TextInput
            label="Exam ends"
            type="datetime-local"
            required
            value={form.endsAt}
            error={errors.endsAt}
            disabled={!draft}
            onChange={(input) => {
              set('endsAt', input.target.value);
            }}
          />
        </div>
        <div className={styles.pair}>
          <TextInput
            label="Registration opens (optional)"
            type="datetime-local"
            value={form.registrationOpensAt}
            error={errors.registrationOpensAt}
            disabled={!draft}
            onChange={(input) => {
              set('registrationOpensAt', input.target.value);
            }}
          />
          <TextInput
            label="Registration deadline"
            type="datetime-local"
            required
            helperText="Cannot be after the exam starts."
            value={form.registrationClosesAt}
            error={errors.registrationClosesAt}
            disabled={!draft}
            onChange={(input) => {
              set('registrationClosesAt', input.target.value);
            }}
          />
        </div>
        <RadioGroup
          legend="How students get a slot"
          required
          options={options.allocationModes.map((mode) => ({
            value: mode,
            label: ALLOCATION_LABEL[mode],
          }))}
          value={form.allocationMode}
          error={errors.allocationMode}
          disabled={!draft}
          onChange={(value) => {
            set('allocationMode', value === 'SELF_SELECT' ? 'SELF_SELECT' : 'ADMIN_ASSIGNED');
          }}
        />
      </form>
      <div className={styles.actions}>
        <Button type="submit" form={formId} loading={pending} disabled={finished}>
          {event ? 'Save changes' : 'Save draft'}
        </Button>
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() =>
            void navigate(
              event ? EXAM_SCHEDULING_PATHS.detail(event.id) : EXAM_SCHEDULING_PATHS.list,
            )
          }
        >
          Cancel
        </Button>
        {event && event.allowedActions?.schedule === true && (
          <Button
            variant="secondary"
            disabled={pending || dirty}
            onClick={() => {
              setScheduling(true);
            }}
          >
            Schedule event
          </Button>
        )}
      </div>
      {event && event.allowedActions?.schedule === true && dirty && (
        <p className={styles.note}>Save your changes before you schedule the event.</p>
      )}
      {scheduling && event && (
        <ScheduleDialog
          event={event}
          timeZone={timeZone}
          onClose={() => {
            setScheduling(false);
          }}
          onScheduled={() => void navigate(EXAM_SCHEDULING_PATHS.detail(event.id))}
        />
      )}
    </Card>
  );
}
