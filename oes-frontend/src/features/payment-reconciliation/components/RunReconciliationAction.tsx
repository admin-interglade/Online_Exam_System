import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { PlayCircle } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useStartReconciliation } from '@/hooks/use-payment-reconciliation';
import { normalizeApiError } from '@/services/api/api-error';
import { type ReconciliationRunRequestResult } from '@/types/payment-reconciliation';

import { RECONCILIATION_PATHS } from '../access';
import { runRequestErrorText } from '../reconciliation-model';

/** The outcome of the last run request, shown by the page under its header. */
export type RunRequestOutcome =
  { kind: 'accepted'; result: ReconciliationRunRequestResult } | { kind: 'error'; message: string };

export interface RunReconciliationActionProps {
  /** True while a run is already in progress: a second one can't be started. */
  runInProgress: boolean;
  onOutcome: (outcome: RunRequestOutcome) => void;
}

/**
 * Run Reconciliation with a confirmation step. The dialog blocks repeat clicks while the request
 * is in flight, and one idempotency key per confirmation guards network retries.
 */
export function RunReconciliationAction({
  runInProgress,
  onOutcome,
}: RunReconciliationActionProps) {
  const start = useStartReconciliation();
  const [confirming, setConfirming] = useState(false);
  const key = useRef('');

  const confirm = async () => {
    try {
      onOutcome({ kind: 'accepted', result: await start.mutateAsync(key.current) });
    } catch (failure: unknown) {
      onOutcome({ kind: 'error', message: runRequestErrorText(normalizeApiError(failure)) });
    } finally {
      setConfirming(false);
    }
  };

  return (
    <>
      <Button
        leadingIcon={<PlayCircle aria-hidden="true" />}
        loading={start.isPending}
        disabled={start.isPending || runInProgress}
        title={runInProgress ? 'A reconciliation is already in progress' : undefined}
        onClick={() => {
          key.current = crypto.randomUUID();
          setConfirming(true);
        }}
      >
        {start.isPending ? 'Starting reconciliation…' : 'Run Reconciliation'}
      </Button>
      <ConfirmDialog
        open={confirming}
        title="Run reconciliation now?"
        description="This compares the payment gateway's transactions and settlements with OES payment records and reports any mismatches. It can take several minutes and does not change any payment."
        confirmLabel="Run Reconciliation"
        onConfirm={confirm}
        onCancel={() => {
          setConfirming(false);
        }}
      />
    </>
  );
}

/** The backend's answer, worded without assuming the run has finished. */
export function RunRequestAlert({
  outcome,
  onDismiss,
}: {
  outcome: RunRequestOutcome;
  onDismiss: () => void;
}) {
  if (outcome.kind === 'error') {
    return (
      <Alert status="error" title="Reconciliation not started" onDismiss={onDismiss}>
        {outcome.message}
      </Alert>
    );
  }
  const { result } = outcome;
  const known = result.status?.known ?? null;
  const link = result.runId ? (
    <Link to={RECONCILIATION_PATHS.run(result.runId)}>Open run {result.runId}</Link>
  ) : undefined;

  if (known === 'SUCCESS' || known === 'PARTIAL') {
    return (
      <Alert
        status={known === 'SUCCESS' ? 'success' : 'warning'}
        title={
          known === 'SUCCESS' ? 'Reconciliation completed' : 'Reconciliation partially completed'
        }
        onDismiss={onDismiss}
        action={link}
      >
        The run finished. Its summary is shown below once the list refreshes.
      </Alert>
    );
  }
  if (known === 'FAILED') {
    return (
      <Alert status="error" title="Reconciliation failed" onDismiss={onDismiss} action={link}>
        The run did not complete. Open it to see the errors the backend reported.
      </Alert>
    );
  }
  return (
    <Alert status="info" title="Reconciliation started" onDismiss={onDismiss} action={link}>
      The request was accepted and the run is in progress. Results are not final until its status
      changes; this page checks automatically.
    </Alert>
  );
}
