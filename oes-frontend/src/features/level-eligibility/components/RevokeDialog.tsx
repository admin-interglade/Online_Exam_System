import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Textarea } from '@/components/inputs/Textarea';
import { Modal } from '@/components/modals/Modal';
import { useRevokeEligibility } from '@/hooks/use-level-eligibility';
import { useNotify } from '@/hooks/use-notify';
import { type EligibilityItem, GRANT_REASON_MAX } from '@/types/level-eligibility';

import {
  describeEligibilityFailure,
  type EligibilityFailure,
  validateRevokeReason,
} from '../eligibility-model';

import styles from '../LevelEligibility.module.css';

/** Withdraws an eligibility. A used one (an attempt exists) cannot be withdrawn: the server refuses. */
export function RevokeDialog({
  examId,
  item,
  onChanged,
  onClose,
}: {
  examId: string;
  item: EligibilityItem;
  onChanged: () => void;
  onClose: () => void;
}) {
  const revoke = useRevokeEligibility(examId);
  const notify = useNotify();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<EligibilityFailure | null>(null);

  const submit = () => {
    if (revoke.isPending) return;
    const problem = validateRevokeReason(reason);
    setError(problem);
    if (problem) return;
    setFailure(null);
    revoke.mutate(
      { eligibilityId: item.eligibilityId, reason: reason.trim() },
      {
        onSuccess: () => {
          notify.success(`${item.name} can no longer start this exam.`, {
            title: 'Eligibility withdrawn',
          });
          onClose();
        },
        onError: (failed) => {
          const described = describeEligibilityFailure(failed, 'revoke');
          setFailure(described);
          if (described.reload) onChanged();
        },
      },
    );
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={revoke.isPending}
      title={`Withdraw eligibility of ${item.name}?`}
      description="The student will no longer be able to start this exam. The reason is recorded in the audit log."
      footer={
        <>
          <Button variant="secondary" disabled={revoke.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={revoke.isPending} onClick={submit}>
            Withdraw eligibility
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
        <Textarea
          label="Reason"
          required
          showCounter
          maxLength={GRANT_REASON_MAX}
          value={reason}
          error={error}
          onChange={(event) => {
            setReason(event.target.value);
            setError(undefined);
          }}
        />
      </div>
    </Modal>
  );
}
