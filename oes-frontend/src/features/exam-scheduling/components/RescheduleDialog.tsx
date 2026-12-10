import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useRefreshEvent, useRescheduleExamEvent } from '@/hooks/use-exam-scheduling';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type ExamEventDetail,
  type RescheduleResult,
  type SchedulingOptions,
} from '@/types/exam-scheduling';

import {
  backendFieldErrors,
  describeSchedulingFailure,
  type FieldErrors,
  formatDateTime,
  formatWindow,
  plural,
  queuedText,
  RESCHEDULE_FIELDS,
  type RescheduleField,
  type RescheduleForm,
  rescheduleFormFrom,
  rescheduleInputFrom,
  type SchedulingFailure,
  validateReschedule,
} from '../scheduling-model';
import { FailureAlert } from './FailureAlert';

import styles from '../ExamScheduling.module.css';

type Step = 'form' | 'review' | 'done';

const HANDLING_OPTIONS = [
  { value: 'KEEP', label: 'Keep the slots where they are' },
  { value: 'SHIFT', label: 'Move every slot by the same amount as the start' },
];

function Facts({ rows }: { rows: readonly { label: string; value: string }[] }) {
  return (
    <dl className={styles.facts}>
      {rows.map((row) => (
        <div key={row.label} className={styles.fact}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Reschedules a scheduled event in three steps: the new dates, a backend-computed preview of the
 * impact (nothing is saved), then an explicit confirmation. The outcome and the number of
 * notifications the server queued come from the response. Delivery is never claimed. After an
 * unclear failure the event is re-read and the preview must be repeated before a retry.
 */
export function RescheduleDialog({
  event,
  options,
  onClose,
}: {
  event: ExamEventDetail;
  options: SchedulingOptions;
  onClose: () => void;
}) {
  const { timeZone } = options;
  const reschedule = useRescheduleExamEvent(event.id);
  const refresh = useRefreshEvent();
  const [form, setForm] = useState<RescheduleForm>(() => rescheduleFormFrom(event, timeZone));
  const [errors, setErrors] = useState<FieldErrors<RescheduleField>>({});
  const [step, setStep] = useState<Step>('form');
  const [preview, setPreview] = useState<RescheduleResult | null>(null);
  const [result, setResult] = useState<RescheduleResult | null>(null);
  const [failure, setFailure] = useState<{ value: SchedulingFailure; issues: string[] } | null>(
    null,
  );
  const pending = reschedule.isPending;

  const set = <K extends RescheduleField>(field: K, value: RescheduleForm[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };

  const fail = (error: unknown, backToForm: boolean) => {
    const apiError = normalizeApiError(error);
    const described = describeSchedulingFailure(apiError, 'reschedule');
    setErrors(backendFieldErrors(apiError, RESCHEDULE_FIELDS));
    setFailure({
      value: described,
      issues:
        apiError.code === 'RESCHEDULE_CONFLICTS_WITH_SLOTS'
          ? apiError.fieldErrors
              .filter((item) => item.field.startsWith('slots.'))
              .map((item) => item.issue)
          : [],
    });
    if (described.reload) void refresh(event.id);
    // The event may have changed: the impact shown is out of date, so review it again.
    if (backToForm || described.reload) {
      setPreview(null);
      setStep('form');
    }
  };

  const review = () => {
    if (pending) return;
    const found = validateReschedule(form, event, timeZone, options.limits.maxReasonLength);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure(null);
    reschedule.mutate(
      { input: rescheduleInputFrom(form, event, timeZone), preview: true },
      {
        onSuccess: (answer) => {
          setPreview(answer);
          setStep('review');
        },
        onError: (error) => {
          fail(error, true);
        },
      },
    );
  };

  const confirm = () => {
    if (pending) return;
    setFailure(null);
    reschedule.mutate(
      { input: rescheduleInputFrom(form, event, timeZone), preview: false },
      {
        onSuccess: (answer) => {
          setResult(answer);
          setStep('done');
        },
        onError: (error) => {
          fail(error, false);
        },
      },
    );
  };

  const current = [
    { label: 'Starts', value: formatDateTime(event.startsAt, timeZone) },
    { label: 'Ends', value: formatDateTime(event.endsAt, timeZone) },
    { label: 'Registration deadline', value: formatDateTime(event.registrationClosesAt, timeZone) },
  ];

  const footer =
    step === 'form' ? (
      <>
        <Button variant="secondary" disabled={pending} onClick={onClose}>
          Cancel
        </Button>
        <Button loading={pending} onClick={review}>
          Review impact
        </Button>
      </>
    ) : step === 'review' ? (
      <>
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() => {
            setStep('form');
          }}
        >
          Back
        </Button>
        <Button loading={pending} disabled={preview?.valid !== true} onClick={confirm}>
          Confirm reschedule
        </Button>
      </>
    ) : (
      <Button onClick={onClose}>Done</Button>
    );

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      preventClose={pending}
      title={step === 'done' ? 'Event rescheduled' : `Reschedule ${event.name}`}
      description={
        step === 'form'
          ? `Times are in ${timeZone}. Nothing changes until you confirm.`
          : step === 'review'
            ? 'Check the impact before you confirm.'
            : undefined
      }
      footer={footer}
    >
      {failure && <FailureAlert failure={failure.value} issues={failure.issues} />}

      {step === 'form' && (
        <div className={styles.form}>
          <section aria-label="Current schedule" className={styles.summary}>
            <strong>Current schedule</strong>
            <Facts rows={current} />
          </section>
          <div className={styles.pair}>
            <TextInput
              label="New start"
              type="datetime-local"
              required
              value={form.startsAt}
              error={errors.startsAt}
              onChange={(input) => {
                set('startsAt', input.target.value);
              }}
            />
            <TextInput
              label="New end"
              type="datetime-local"
              required
              value={form.endsAt}
              error={errors.endsAt}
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
              onChange={(input) => {
                set('registrationOpensAt', input.target.value);
              }}
            />
            <TextInput
              label="Registration deadline"
              type="datetime-local"
              required
              value={form.registrationClosesAt}
              error={errors.registrationClosesAt}
              onChange={(input) => {
                set('registrationClosesAt', input.target.value);
              }}
            />
          </div>
          {event.slotCount > 0 && (
            <RadioGroup
              legend="Slots"
              options={HANDLING_OPTIONS}
              value={form.slotHandling}
              helperText="Students keep their slot either way. Slots must stay inside the new exam window."
              error={errors.slotHandling}
              onChange={(value) => {
                set('slotHandling', value === 'SHIFT' ? 'SHIFT' : 'KEEP');
              }}
            />
          )}
          <Textarea
            label="Reason for the change"
            required
            showCounter
            maxLength={options.limits.maxReasonLength}
            value={form.reason}
            error={errors.reason}
            onChange={(input) => {
              set('reason', input.target.value);
            }}
          />
        </div>
      )}

      {step === 'review' && preview && (
        <div className={styles.form}>
          <Facts
            rows={[
              {
                label: 'Current schedule',
                value: formatWindow(event.startsAt, event.endsAt, timeZone),
              },
              {
                label: 'Proposed schedule',
                value: proposedWindow(form, timeZone),
              },
              { label: 'Students affected', value: String(preview.impact.affectedStudents) },
              { label: 'Schools affected', value: String(preview.impact.affectedSchools) },
              {
                label: 'Slots',
                value:
                  preview.impact.slotCount === 0
                    ? 'No slots'
                    : `${plural(preview.impact.slotCount, 'slot')}, ${String(preview.impact.shiftedSlotCount)} moved`,
              },
            ]}
          />
          {preview.valid ? (
            <Alert status="info" title="Ready to apply">
              Students keep their slots. After you confirm, the system queues notifications of the
              revised schedule; you will see how many were queued.
            </Alert>
          ) : (
            <Alert status="error" title="This schedule cannot be applied">
              These slots would fall outside the new exam window. Go back and change the dates, or
              choose to move the slots with the event.
              <ul className={styles.rejections}>
                {preview.impact.conflicts.map((conflict) => (
                  <li key={conflict.slotId}>
                    {formatDateTime(conflict.startsAt, timeZone)} to{' '}
                    {formatDateTime(conflict.endsAt, timeZone)}: {conflict.reason}
                  </li>
                ))}
              </ul>
            </Alert>
          )}
          <p>
            <span className={styles.strong}>Reason:</span> {form.reason.trim()}
          </p>
        </div>
      )}

      {step === 'done' && result && (
        <div className={styles.form}>
          <Alert status="success" title="The event was rescheduled">
            The server confirmed the new schedule.
            {result.notifications
              ? ` ${queuedText(result.notifications.students, result.notifications.schools)}`
              : ''}
          </Alert>
          <Facts
            rows={[
              {
                label: 'New schedule',
                value: formatWindow(result.event.startsAt, result.event.endsAt, timeZone),
              },
              {
                label: 'Registration deadline',
                value: formatDateTime(result.event.registrationClosesAt, timeZone),
              },
              { label: 'Students affected', value: String(result.impact.affectedStudents) },
              {
                label: 'Slots moved',
                value: String(result.impact.shiftedSlotCount),
              },
            ]}
          />
        </div>
      )}
    </Modal>
  );
}

function proposedWindow(form: RescheduleForm, timeZone: string): string {
  return `${form.startsAt.replace('T', ' ')} to ${form.endsAt.replace('T', ' ')} (${timeZone}); deadline ${form.registrationClosesAt.replace('T', ' ')}`;
}
