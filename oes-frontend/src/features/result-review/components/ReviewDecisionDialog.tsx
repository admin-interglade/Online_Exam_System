import { type SyntheticEvent, useId, useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Textarea } from '@/components/inputs/Textarea';
import { Modal } from '@/components/modals/Modal';
import { useReviewDecision } from '@/hooks/use-result-review';
import { type ReviewDecision, type ReviewDecisionResult } from '@/types/result-review';

import {
  DECISION_LABELS,
  describeFailure,
  REASON_MAX_LENGTH,
  reasonProblem,
  reasonRequired,
  refusedField,
} from '../review-model';

import styles from '../ResultReview.module.css';

interface ReviewDecisionDialogProps {
  readonly attemptId: string;
  readonly studentName: string;
  /** The decision being recorded; null when the dialog is closed. */
  readonly decision: ReviewDecision | null;
  readonly onClose: () => void;
  readonly onDone: (result: ReviewDecisionResult) => void;
}

const EXPLANATION: Record<ReviewDecision, string> = {
  APPROVE: 'The result becomes eligible for publication.',
  WITHHOLD:
    'The result is kept back from publication and from the rankings until it is approved again.',
  DISQUALIFY:
    'The result is excluded from publication and the rankings. This cannot be undone here.',
};

/** Approve, withhold or disqualify one result. A reason is required except to approve. */
export function ReviewDecisionDialog(props: ReviewDecisionDialogProps) {
  // Remount per decision so the reason and errors start empty each time.
  return props.decision ? (
    <DecisionForm key={props.decision} {...props} decision={props.decision} />
  ) : null;
}

function DecisionForm({
  attemptId,
  studentName,
  decision,
  onClose,
  onDone,
}: ReviewDecisionDialogProps & { readonly decision: ReviewDecision }) {
  const formId = useId();
  const mutation = useReviewDecision(attemptId);
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const problem = reasonProblem(decision, reason);
  const failure = mutation.error ? describeFailure(mutation.error, 'decide') : null;
  const serverRefusedReason = refusedField(mutation.error, 'reason');
  const label = DECISION_LABELS[decision];

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTouched(true);
    if (problem || mutation.isPending) return;
    mutation.mutate(
      { decision, reason },
      {
        onSuccess: (result) => {
          onDone(result);
        },
      },
    );
  };

  const close = () => {
    if (!mutation.isPending) onClose();
  };

  return (
    <Modal
      open
      onClose={close}
      preventClose={mutation.isPending}
      title={`${label} result?`}
      description={`${studentName}. ${EXPLANATION[decision]}`}
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant={decision === 'APPROVE' ? 'primary' : 'danger'}
            loading={mutation.isPending}
          >
            {label} result
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.column} onSubmit={submit} noValidate>
        {failure && (
          <Alert status="error" title={failure.title}>
            {failure.message}
            {failure.issues.length > 0 && (
              <ul className={styles.blockers}>
                {failure.issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            )}
          </Alert>
        )}
        <Textarea
          label={reasonRequired(decision) ? 'Reason (required)' : 'Note (optional)'}
          value={reason}
          maxLength={REASON_MAX_LENGTH}
          showCounter
          rows={4}
          required={reasonRequired(decision)}
          disabled={mutation.isPending}
          helperText="Recorded in the review history and the audit log."
          error={
            touched && problem
              ? problem
              : serverRefusedReason
                ? 'The server did not accept this reason. Use 5 to 500 characters.'
                : undefined
          }
          onChange={(event) => setReason(event.target.value)}
          onBlur={() => setTouched(true)}
        />
      </form>
    </Modal>
  );
}
