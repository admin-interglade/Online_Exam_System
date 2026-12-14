import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useSaveMaintenance } from '@/hooks/use-operations';
import { type MaintenanceWindow } from '@/types/operations';

import {
  describeOpsFailure,
  maintenanceInput,
  type MaintenanceValues,
  type OpsFailure,
  toLocalInput,
  validateMaintenance,
} from '../operations-model';

import styles from '../Operations.module.css';

/** Plans (or edits) a maintenance window. Security and availability alerts are never muted. */
export function MaintenanceDialog({
  window: existing,
  onClose,
}: {
  window: MaintenanceWindow | null;
  onClose: () => void;
}) {
  const save = useSaveMaintenance(existing?.id ?? null);
  const [values, setValues] = useState<MaintenanceValues>({
    title: existing?.title ?? '',
    scope: existing?.scope ?? '',
    startsAt: toLocalInput(existing?.startsAt ?? null),
    endsAt: toLocalInput(existing?.endsAt ?? null),
    suppress: existing?.suppress.join(', ') ?? '',
  });
  const [errors, setErrors] = useState<Partial<Record<keyof MaintenanceValues, string>>>({});
  const [failure, setFailure] = useState<OpsFailure | null>(null);

  const set = (key: keyof MaintenanceValues, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const submit = () => {
    if (save.isPending) return;
    const problems = validateMaintenance(values);
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    setFailure(null);
    save.mutate(maintenanceInput(values), {
      onSuccess: onClose,
      onError: (error) => {
        setFailure(describeOpsFailure(error, 'save'));
      },
    });
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={save.isPending}
      title={existing ? 'Edit maintenance window' : 'Plan a maintenance window'}
      description="Expected alerts are muted during the window. Security and critical availability alerts keep firing."
      footer={
        <>
          <Button variant="secondary" disabled={save.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            Save window
          </Button>
        </>
      }
    >
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
          {failure.issues.length > 0 && (
            <ul>
              {failure.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      <div className={styles.column}>
        <TextInput
          label="Title"
          required
          maxLength={200}
          value={values.title}
          error={errors.title}
          onChange={(event) => {
            set('title', event.target.value);
          }}
        />
        <TextInput
          label="Scope"
          required
          maxLength={100}
          helperText="A service or area in lower case, for example exam-api, or all."
          value={values.scope}
          error={errors.scope}
          onChange={(event) => {
            set('scope', event.target.value);
          }}
        />
        <TextInput
          label="Alerts to mute"
          maxLength={2000}
          helperText="Alert names separated by commas. Leave empty to mute the whole scope."
          value={values.suppress}
          error={errors.suppress}
          onChange={(event) => {
            set('suppress', event.target.value);
          }}
        />
        <TextInput
          label="Starts"
          required
          type="datetime-local"
          value={values.startsAt}
          error={errors.startsAt}
          onChange={(event) => {
            set('startsAt', event.target.value);
          }}
        />
        <TextInput
          label="Ends"
          required
          type="datetime-local"
          value={values.endsAt}
          error={errors.endsAt}
          onChange={(event) => {
            set('endsAt', event.target.value);
          }}
        />
      </div>
    </Modal>
  );
}
