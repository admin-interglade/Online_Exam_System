import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useCreateIncident } from '@/hooks/use-operations';
import { type IncidentDetail, type OpsAlert } from '@/types/operations';

import {
  describeOpsFailure,
  incidentCreateInput,
  type IncidentCreateValues,
  type OpsFailure,
  SEVERITY_OPTIONS,
  TITLE_MAX,
  validateIncidentCreate,
} from '../operations-model';

import styles from '../Operations.module.css';

/** Opens an incident, optionally from an alert (which then links to it). */
export function IncidentCreateDialog({
  alert,
  onCreated,
  onClose,
}: {
  alert?: OpsAlert;
  onCreated: (incident: IncidentDetail) => void;
  onClose: () => void;
}) {
  const create = useCreateIncident();
  const [values, setValues] = useState<IncidentCreateValues>({
    title: alert ? alert.summary.slice(0, TITLE_MAX) : '',
    severity: alert?.severity ?? null,
    affectedService: alert?.service ?? '',
    affectedFunctionality: '',
  });
  const [errors, setErrors] = useState<Partial<Record<keyof IncidentCreateValues, string>>>({});
  const [failure, setFailure] = useState<OpsFailure | null>(null);

  const set = <K extends keyof IncidentCreateValues>(key: K, value: IncidentCreateValues[K]) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const submit = () => {
    if (create.isPending) return;
    const problems = validateIncidentCreate(values);
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    setFailure(null);
    create.mutate(incidentCreateInput(values, alert?.id ?? null), {
      onSuccess: (incident) => {
        onCreated(incident);
        onClose();
      },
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
      preventClose={create.isPending}
      title="Open an incident"
      description="Track the response to a production problem."
      footer={
        <>
          <Button variant="secondary" disabled={create.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={create.isPending} onClick={submit}>
            Open incident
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
          label="Title"
          required
          maxLength={TITLE_MAX}
          value={values.title}
          error={errors.title}
          onChange={(event) => {
            set('title', event.target.value);
          }}
        />
        <Select
          label="Severity"
          required
          options={SEVERITY_OPTIONS}
          value={values.severity}
          error={errors.severity}
          onChange={(value) => {
            set('severity', value as IncidentCreateValues['severity']);
          }}
        />
        <TextInput
          label="Affected service"
          maxLength={100}
          value={values.affectedService}
          onChange={(event) => {
            set('affectedService', event.target.value);
          }}
        />
        <TextInput
          label="Affected functionality"
          maxLength={200}
          value={values.affectedFunctionality}
          onChange={(event) => {
            set('affectedFunctionality', event.target.value);
          }}
        />
      </div>
    </Modal>
  );
}
