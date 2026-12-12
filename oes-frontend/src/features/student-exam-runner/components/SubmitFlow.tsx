import { useEffect, useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { Modal } from '@/components/modals/Modal';
import { type SubmissionSummary } from '@/types/exam-runner';

import { formatClock, mapRunnerError } from '../runner-model';
import { type PreparedSubmit } from '../use-exam-controller';

import styles from '../ExamRunner.module.css';

interface SubmitFlowProps {
  /** Syncs the answers and reads the server's counts. Nothing is submitted by it. */
  prepare: () => Promise<PreparedSubmit>;
  submit: () => Promise<unknown>;
  /** Whole seconds left on the server's clock (live). */
  remaining: number;
  /** The submit is being sent again after a lost connection. */
  retrying: boolean;
  onClose: () => void;
}

type Stage =
  { kind: 'checking' } | { kind: 'blocked' } | { kind: 'ready'; summary: SubmissionSummary };

/**
 * The manual submit, step by step: (1) every answer must be on the server, (2) the server's own
 * counts are shown, (3) the student confirms. Mounted only while the flow is open, so each
 * opening starts at step 1. Offline or unsynced answers block the submit: the server never
 * finalizes data it has not received.
 */
export function SubmitFlow({ prepare, submit, remaining, retrying, onClose }: SubmitFlowProps) {
  const [stage, setStage] = useState<Stage>({ kind: 'checking' });
  const [round, setRound] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const prepareRef = useRef(prepare);

  useEffect(() => {
    prepareRef.current = prepare;
  });

  useEffect(() => {
    let cancelled = false;
    void prepareRef
      .current()
      .then((result) => {
        if (cancelled) return;
        if (result.kind === 'READY') setStage({ kind: 'ready', summary: result.summary });
        else if (result.kind === 'UNSYNCED') setStage({ kind: 'blocked' });
        // FINISHED: the screen switches to the confirmation page by itself.
      })
      .catch(() => {
        if (!cancelled) setStage({ kind: 'blocked' });
      });
    return () => {
      cancelled = true;
    };
  }, [round]);

  const confirm = async () => {
    setError(null);
    try {
      await submit();
    } catch (failure) {
      const mapped = mapRunnerError(failure);
      setError(
        mapped.kind === 'transient'
          ? 'We could not submit the exam. Check your connection and try again; your answers are safe.'
          : mapped.message,
      );
      throw failure;
    }
  };

  if (stage.kind === 'ready') {
    const { summary } = stage;
    return (
      <ConfirmDialog
        open
        title="Submit the exam?"
        description={
          <span>
            <span className={styles.counts}>
              <span>Total questions: {summary.totalQuestions}</span>
              <span>Answered: {summary.answered}</span>
              <span>Unanswered: {summary.unanswered}</span>
              <span>Marked for review: {summary.markedForReview}</span>
              <span>Answered and marked for review: {summary.answeredAndMarked}</span>
              <span>Time remaining: {formatClock(remaining)}</span>
            </span>
            <span className={styles.dialogNote}>
              <TriangleAlert aria-hidden="true" /> You cannot change your answers after you submit.
              This cannot be undone.
            </span>
            {retrying ? (
              <span role="status" className={styles.dialogNote}>
                Connection lost. Trying again…
              </span>
            ) : null}
            {error ? (
              <span role="alert" className={styles.dialogError}>
                {error}
              </span>
            ) : null}
          </span>
        }
        confirmLabel="Submit exam"
        cancelLabel="Keep working"
        onConfirm={confirm}
        onError={() => undefined}
        onCancel={onClose}
      />
    );
  }

  const blocked = stage.kind === 'blocked';
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={blocked ? 'Your answers are not saved yet' : 'Submit the exam?'}
      description={
        blocked
          ? 'Your latest answers have not reached the server. Reconnect and try again. You can keep answering; your answers are kept on this device.'
          : 'Checking that all your answers are saved…'
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep working
          </Button>
          {blocked ? (
            <Button
              onClick={() => {
                setStage({ kind: 'checking' });
                setRound((value) => value + 1);
              }}
            >
              Retry
            </Button>
          ) : null}
        </>
      }
    >
      {blocked ? null : <span aria-busy="true" />}
    </Modal>
  );
}
