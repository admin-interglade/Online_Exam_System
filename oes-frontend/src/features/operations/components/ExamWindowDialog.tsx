import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Checkbox } from '@/components/inputs/Checkbox';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useUpdateExamWindow } from '@/hooks/use-operations';
import { type ExamWindow } from '@/types/operations';

import { describeOpsFailure, type OpsFailure, validateMinutes } from '../operations-model';

import styles from '../Operations.module.css';

/** Changes how long before and after an exam the stricter alert profile applies. */
export function ExamWindowDialog({
  window: target,
  onClose,
}: {
  window: ExamWindow;
  onClose: () => void;
}) {
  const update = useUpdateExamWindow();
  const [prep, setPrep] = useState(String(target.prepMinutes));
  const [grace, setGrace] = useState(String(target.gracePeriodMinutes));
  const [profile, setProfile] = useState<'exam' | 'normal'>(target.alertProfile);
  const [enabled, setEnabled] = useState(target.enabled);
  const [errors, setErrors] = useState<{ prep?: string; grace?: string }>({});
  const [failure, setFailure] = useState<OpsFailure | null>(null);

  const submit = () => {
    if (update.isPending) return;
    const problems = {
      prep: validateMinutes(prep, 'Preparation time'),
      grace: validateMinutes(grace, 'Grace period'),
    };
    setErrors(problems);
    if (problems.prep || problems.grace) return;
    setFailure(null);
    update.mutate(
      {
        examId: target.examId,
        update: {
          prepMinutes: Number(prep),
          gracePeriodMinutes: Number(grace),
          alertProfile: profile,
          enabled,
        },
      },
      {
        onSuccess: onClose,
        onError: (error) => {
          setFailure(describeOpsFailure(error, 'save'));
        },
      },
    );
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={update.isPending}
      title="Exam monitoring window"
      description={target.examName}
      footer={
        <>
          <Button variant="secondary" disabled={update.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={update.isPending} onClick={submit}>
            Save window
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
          label="Preparation (minutes before the exam)"
          inputMode="numeric"
          value={prep}
          error={errors.prep}
          onChange={(event) => {
            setPrep(event.target.value);
            setErrors({});
          }}
        />
        <TextInput
          label="Grace period (minutes after the exam)"
          inputMode="numeric"
          value={grace}
          error={errors.grace}
          onChange={(event) => {
            setGrace(event.target.value);
            setErrors({});
          }}
        />
        <Select
          label="Alert profile"
          options={[
            { value: 'exam', label: 'Exam: stricter thresholds' },
            { value: 'normal', label: 'Normal thresholds' },
          ]}
          value={profile}
          onChange={(value) => {
            if (value === 'exam' || value === 'normal') setProfile(value);
          }}
        />
        <Checkbox
          label="Use heightened monitoring for this exam"
          checked={enabled}
          onChange={(event) => {
            setEnabled(event.target.checked);
          }}
        />
      </div>
    </Modal>
  );
}
