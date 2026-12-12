import { useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { CalendarClock, Send } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog';
import { CheckboxGroup } from '@/components/inputs/CheckboxGroup';
import { DatePicker } from '@/components/inputs/DatePicker';
import { MultiSelect } from '@/components/inputs/MultiSelect';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { Select } from '@/components/inputs/Select';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { TimePicker } from '@/components/inputs/TimePicker';
import { Skeleton } from '@/components/loaders/Skeleton';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import {
  useBroadcast,
  useBroadcastTargetOptions,
  useCreateBroadcast,
  usePreviewAudience,
  useUpdateBroadcast,
} from '@/hooks/use-broadcast-queries';
import { useForm } from '@/hooks/use-form';
import { useNotify } from '@/hooks/use-notify';
import { useUnsavedChangesWarning } from '@/hooks/use-unsaved-changes-warning';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type AudiencePreview,
  type Broadcast,
  type BroadcastChannel,
  type NamedTarget,
  type SendMode,
  type TargetOptions,
  type TargetType,
} from '@/types/broadcasts';

import {
  broadcastServerErrors,
  type BroadcastValues,
  EMPTY_BROADCAST,
  FALLBACK_LIMITS,
  listsFor,
  localNow,
  saveFailure,
  targetingKey,
  type TargetList,
  toInput,
  toTargeting,
  toUpdate,
  validateBroadcast,
  valuesFromBroadcast,
} from '../broadcast-form-model';
import { channelList, formatCount } from '../broadcast-labels';
import { AudiencePreviewPanel } from '../components/AudiencePreviewPanel';
import { BROADCAST_PATHS, listPathFrom } from '../paths';

import styles from '../Broadcasts.module.css';

const SEND_MODE_OPTIONS = [
  { value: 'IMMEDIATE', label: 'Send now' },
  { value: 'SCHEDULED', label: 'Schedule for later' },
];
const LIST_FIELDS: Readonly<
  Record<
    TargetList,
    { label: string; source: 'schools' | 'categories' | 'examLevels'; empty: string }
  >
> = {
  schoolIds: { label: 'Schools', source: 'schools', empty: 'No schools found' },
  categoryIds: { label: 'Categories', source: 'categories', empty: 'No categories found' },
  examLevelIds: { label: 'Exam levels', source: 'examLevels', empty: 'No exam levels found' },
};
/** Thrown inside the form when the administrator closes the confirmation without sending. */
const NOT_CONFIRMED = new Error('not-confirmed');

/** Create a broadcast (`/new`) or change a scheduled one (`/:broadcastId/edit`). */
export function BroadcastFormPage() {
  const { broadcastId } = useParams();
  const location = useLocation();
  const options = useBroadcastTargetOptions();
  const broadcast = useBroadcast(broadcastId ?? '');
  const backTo = broadcastId ? BROADCAST_PATHS.detail(broadcastId) : listPathFrom(location.state);
  const heading = broadcastId ? 'Edit broadcast' : 'New broadcast';

  if (options.isPending || (broadcastId !== undefined && broadcast.isPending)) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  const failed = options.isError
    ? options
    : broadcastId !== undefined && broadcast.isError
      ? broadcast
      : null;
  if (failed) {
    const kind = normalizeApiError(failed.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title={heading} />
        <ErrorState
          title={
            kind === 'notFound' ? 'Broadcast not found' : 'The broadcast form could not be loaded'
          }
          message={
            kind === 'forbidden' ? 'You do not have permission to send broadcasts.' : undefined
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void failed.refetch()
          }
          retrying={failed.isFetching}
        />
        <Link to={backTo}>Back</Link>
      </div>
    );
  }
  if (!options.data) return null;
  const editing = broadcastId !== undefined ? (broadcast.data ?? null) : null;
  if (editing && !editing.allowedActions.includes('EDIT')) {
    return (
      <div className={styles.page}>
        <PageHeader title={heading} />
        <Alert status="warning" title="This broadcast can no longer be changed">
          Only a scheduled broadcast that has not started can be edited.
        </Alert>
        <Link to={backTo}>Back to the broadcast</Link>
      </div>
    );
  }
  return (
    <BroadcastForm key={editing?.broadcastId ?? 'new'} broadcast={editing} options={options.data} />
  );
}

function BroadcastForm({
  broadcast,
  options,
}: {
  broadcast: Broadcast | null;
  options: TargetOptions;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const returnState: unknown = location.state;
  const notify = useNotify();
  const create = useCreateBroadcast();
  const update = useUpdateBroadcast(broadcast?.broadcastId ?? '');
  const previewAudience = usePreviewAudience();
  const limits = { ...FALLBACK_LIMITS, ...options.limits };
  const { timeZone } = options;
  // One id per form: a repeated submit of the same form never creates a second broadcast.
  const clientRequestId = useRef(crypto.randomUUID());
  const [saved, setSaved] = useState(false);
  const [preview, setPreview] = useState<{ key: string; data: AudiencePreview } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [gateError, setGateError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const decision = useRef<{ resolve: () => void; reject: (reason: unknown) => void } | null>(null);

  const form = useForm<BroadcastValues>({
    initialValues: broadcast ? valuesFromBroadcast(broadcast) : EMPTY_BROADCAST,
    validateForm: (values) => validateBroadcast(values, limits, timeZone),
    // Valid: ask for confirmation. The promise settles when the dialog sends or is closed, so the
    // form stays "submitting" (and blocks a second submit) in between.
    onSubmit: (values) => {
      if (!preview || preview.key !== targetingKey(values)) {
        setGateError('Preview the audience before sending. It changed since the last preview.');
        throw NOT_CONFIRMED;
      }
      if (preview.data.totalEligible === 0) {
        setGateError('No students match this audience. Change it and preview again.');
        throw NOT_CONFIRMED;
      }
      setGateError(null);
      setConfirming(true);
      return new Promise<void>((resolve, reject) => {
        decision.current = { resolve, reject };
      });
    },
  });
  const { values } = form;
  const scheduled = values.sendMode === 'SCHEDULED';
  const key = targetingKey(values);
  const stale = preview !== null && preview.key !== key;
  const ready = preview !== null && !stale && preview.data.totalEligible > 0;
  const blocker = useUnsavedChangesWarning(form.isDirty && !form.isSubmitting && !saved);
  const targetType = form.getFieldProps('targetType');
  const sendMode = form.getFieldProps('sendMode');
  const channels = form.getFieldProps('channels');
  const scheduledDate = form.getFieldProps('scheduledDate');
  const scheduledTime = form.getFieldProps('scheduledTime');
  const backTo = broadcast
    ? BROADCAST_PATHS.detail(broadcast.broadcastId)
    : listPathFrom(returnState);
  const today = localNow(timeZone).slice(0, 10);
  const submitFailure =
    form.submitError !== null && form.submitError !== NOT_CONFIRMED ? form.submitError : null;

  const runPreview = async () => {
    const errors = validateBroadcast(values, limits, timeZone);
    const blocking = (
      ['targetType', 'schoolIds', 'categoryIds', 'examLevelIds', 'channels'] as const
    ).filter((field) => errors[field] !== undefined);
    if (blocking.length > 0) {
      for (const field of blocking) form.setFieldError(field, errors[field] ?? '');
      setPreviewError('Choose the target audience and at least one channel first.');
      return;
    }
    const request = toTargeting(values);
    if (!request) return;
    setPreviewError(null);
    setGateError(null);
    try {
      const data = await previewAudience.mutateAsync(request);
      setPreview({ key: targetingKey(values), data });
    } catch (error: unknown) {
      for (const [field, message] of Object.entries(broadcastServerErrors(error))) {
        form.setFieldError(field, message);
      }
      const kind = normalizeApiError(error).kind;
      setPreviewError(
        kind === 'validation'
          ? 'The server did not accept this audience. Check the highlighted fields.'
          : kind === 'forbidden'
            ? 'You do not have permission to preview audiences.'
            : 'The server could not count the audience. Try again.',
      );
    }
  };

  const send = async () => {
    try {
      const result = broadcast
        ? await update.mutateAsync(toUpdate(values))
        : await create.mutateAsync(toInput(values, clientRequestId.current));
      setSaved(true);
      setConfirming(false);
      notify.success(
        result.status === 'SCHEDULED'
          ? `“${result.title}” is scheduled. It can be changed or cancelled until it starts.`
          : `“${result.title}” is being processed. Delivery numbers appear as notifications are sent.`,
        { title: result.status === 'SCHEDULED' ? 'Broadcast scheduled' : 'Broadcast started' },
      );
      await navigate(BROADCAST_PATHS.detail(result.broadcastId), {
        state: returnState,
        replace: true,
      });
      decision.current?.resolve();
    } catch (error: unknown) {
      for (const [field, message] of Object.entries(broadcastServerErrors(error))) {
        form.setFieldError(field, message);
      }
      setConfirming(false);
      decision.current?.reject(error);
    }
  };

  const audienceLabel = options.targetTypes.find((item) => item.code === values.targetType)?.label;
  const scheduleText = scheduled
    ? `${values.scheduledDate ?? ''} at ${values.scheduledTime ?? ''} (${timeZone})`
    : null;

  return (
    <div className={styles.page}>
      <PageHeader
        title={broadcast ? `Edit ${broadcast.title}` : 'New broadcast'}
        description="Fields marked * are required. Preview the audience before sending."
        breadcrumbs={
          <Link to={backTo} state={returnState}>
            {broadcast ? 'Back to the broadcast' : 'Back to broadcasts'}
          </Link>
        }
      />
      <form
        noValidate
        aria-label={broadcast ? 'Edit broadcast' : 'New broadcast'}
        aria-busy={form.isSubmitting}
        className={styles.form}
        onSubmit={(event) => void form.handleSubmit(event)}
      >
        <div className={styles.layout}>
          <div className={styles.column}>
            <Card as="section" aria-label="Announcement" title="Announcement">
              <div className={styles.column}>
                <TextInput
                  label="Title"
                  required
                  maxLength={limits.title}
                  autoComplete="off"
                  {...form.getInputProps('title')}
                />
                <Textarea
                  label="Message"
                  required
                  rows={8}
                  maxLength={limits.message}
                  helperText="Plain text. It is sent as written on every selected channel."
                  {...form.getInputProps('message')}
                />
              </div>
            </Card>
            <Card as="section" aria-label="Audience" title="Audience">
              <div className={styles.fields}>
                <Select
                  label="Target audience"
                  required
                  className={styles.full}
                  options={options.targetTypes.map((item) => ({
                    value: item.code,
                    label: item.label,
                  }))}
                  placeholder="Choose who receives it"
                  helperText="The server works out the students. Only active students are included."
                  name={targetType.name}
                  value={targetType.value}
                  error={targetType.error}
                  onBlur={targetType.onBlur}
                  onChange={(value) => {
                    targetType.onChange(value as TargetType | null);
                  }}
                />
                {listsFor(values.targetType).map((list) => {
                  const field = form.getFieldProps(list);
                  const { label, source, empty } = LIST_FIELDS[list];
                  const items: NamedTarget[] = options[source];
                  return (
                    <MultiSelect
                      key={list}
                      label={label}
                      required={values.targetType !== 'COMBINATION'}
                      options={items.map((item) => ({ value: item.id, label: item.name }))}
                      placeholder={`Select ${label.toLowerCase()}`}
                      emptyText={empty}
                      searchable
                      clearable
                      helperText={
                        list === 'examLevelIds'
                          ? 'Students registered for an exam of the level.'
                          : undefined
                      }
                      value={field.value}
                      error={field.error}
                      onBlur={field.onBlur}
                      onChange={field.onChange}
                    />
                  );
                })}
                <CheckboxGroup
                  legend="Channels"
                  required
                  className={styles.full}
                  orientation="horizontal"
                  options={options.channels.map((item) => ({
                    value: item.code,
                    label: item.label,
                  }))}
                  helperText="Students who opted out of a channel do not receive it there."
                  name={channels.name}
                  value={channels.value}
                  error={channels.error}
                  onChange={(value) => {
                    channels.onChange(value as BroadcastChannel[]);
                  }}
                />
              </div>
            </Card>
            <Card as="section" aria-label="Delivery" title="Delivery">
              <div className={styles.fields}>
                {broadcast ? (
                  <p className={`${styles.muted} ${styles.full}`}>
                    This broadcast stays scheduled. Change its date and time below.
                  </p>
                ) : (
                  <RadioGroup
                    legend="Send mode"
                    required
                    className={styles.full}
                    options={SEND_MODE_OPTIONS}
                    name={sendMode.name}
                    value={sendMode.value}
                    error={sendMode.error}
                    onBlur={sendMode.onBlur}
                    onChange={(value) => {
                      sendMode.onChange(value as SendMode);
                    }}
                  />
                )}
                {scheduled && (
                  <>
                    <DatePicker
                      label="Scheduled date"
                      required
                      min={today}
                      name={scheduledDate.name}
                      value={scheduledDate.value}
                      error={scheduledDate.error}
                      onBlur={scheduledDate.onBlur}
                      onChange={scheduledDate.onChange}
                    />
                    <TimePicker
                      label="Scheduled time"
                      required
                      helperText={`Time zone: ${timeZone}`}
                      name={scheduledTime.name}
                      value={scheduledTime.value}
                      error={scheduledTime.error}
                      onBlur={scheduledTime.onBlur}
                      onChange={scheduledTime.onChange}
                    />
                  </>
                )}
              </div>
            </Card>
          </div>
          <AudiencePreviewPanel
            preview={preview?.data ?? null}
            stale={stale}
            loading={previewAudience.isPending}
            error={previewError}
            onPreview={() => void runPreview()}
          />
        </div>
        {gateError !== null && (
          <Alert status="warning" title="Preview the audience first">
            {gateError}
          </Alert>
        )}
        {submitFailure !== null && (
          <Alert status="error" title={scheduled ? 'Not scheduled' : 'Not sent'}>
            {saveFailure(submitFailure)} Your input is still in the form.
          </Alert>
        )}
        <div className={styles.actions}>
          <Button
            variant="tertiary"
            disabled={form.isSubmitting}
            onClick={() => void navigate(backTo, { state: returnState })}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            size="lg"
            loading={form.isSubmitting}
            disabled={!ready}
            leadingIcon={
              scheduled ? <CalendarClock aria-hidden="true" /> : <Send aria-hidden="true" />
            }
          >
            {broadcast ? 'Save changes' : scheduled ? 'Schedule' : 'Send now'}
          </Button>
        </div>
        {!ready && (
          <p className={styles.muted} role="status">
            {preview === null
              ? 'Preview the audience to enable sending.'
              : stale
                ? 'Preview the audience again to enable sending.'
                : 'No students match this audience.'}
          </p>
        )}
      </form>
      <ConfirmDialog
        open={confirming}
        title={
          broadcast
            ? 'Save the changes to this broadcast?'
            : scheduled
              ? 'Schedule this broadcast?'
              : 'Send this broadcast now?'
        }
        confirmLabel={broadcast ? 'Save changes' : scheduled ? 'Schedule broadcast' : 'Send now'}
        description={
          <span className={styles.summary}>
            <span>
              <strong>Title:</strong> {values.title.trim()}
            </span>
            <span>
              <strong>Target audience:</strong> {audienceLabel ?? '—'}
            </span>
            <span>
              <strong>Channels:</strong> {channelList(values.channels)}
            </span>
            <span>
              <strong>Previewed recipients:</strong>{' '}
              {preview ? `${formatCount(preview.data.totalEligible)} students` : '—'}
              {scheduled ? ' (counted again when it is sent)' : ''}
            </span>
            {scheduleText !== null && (
              <span>
                <strong>Scheduled for:</strong> {scheduleText}
              </span>
            )}
          </span>
        }
        onCancel={() => {
          setConfirming(false);
          decision.current?.reject(NOT_CONFIRMED);
        }}
        onConfirm={send}
      />
      <UnsavedChangesDialog blocker={blocker} />
    </div>
  );
}
