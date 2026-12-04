import { Alert } from '@/components/alerts/Alert';
import { type ReconciliationRun } from '@/types/payment-reconciliation';

import {
  formatCount,
  formatDateTime,
  formatMoney,
  formatPeriod,
  humanize,
  NOT_AVAILABLE,
  RUN_STATUS_TEXT,
} from '../reconciliation-model';
import { CodeBadge } from './CodeBadge';

import styles from '../Reconciliation.module.css';

/** One run's summary exactly as reported. Values the backend did not send say "Not available". */
export function RunSummary({ run }: { run: ReconciliationRun }) {
  const { totals } = run;
  const items = [
    { label: 'Run ID', value: run.id },
    { label: 'Executed', value: formatDateTime(run.executedAt) },
    { label: 'Period', value: formatPeriod(run.periodStart, run.periodEnd) },
    { label: 'Started by', value: run.trigger ? humanize(run.trigger) : NOT_AVAILABLE },
    { label: 'Transactions processed', value: formatCount(totals.processed) },
    { label: 'Matched', value: formatCount(totals.matched) },
    { label: 'Mismatched', value: formatCount(totals.mismatched) },
    { label: 'Missing', value: formatCount(totals.missing) },
    { label: 'Unresolved', value: formatCount(totals.unresolved) },
    {
      label: 'Amount discrepancy',
      value: run.amountDiscrepancy
        ? formatMoney(run.amountDiscrepancy.amount, run.amountDiscrepancy.currency)
        : NOT_AVAILABLE,
    },
  ];

  return (
    <div className={styles.summary}>
      <div className={styles.summaryStatus}>
        <CodeBadge value={run.status} table={RUN_STATUS_TEXT} srPrefix="Run status" />
        {run.status.known === 'IN_PROGRESS' && (
          <span className={styles.muted}>
            Results are not final yet. This page refreshes while the run is in progress.
          </span>
        )}
      </div>
      <dl className={styles.stats}>
        {items.map((item) => (
          <div key={item.label} className={styles.stat}>
            <dt>{item.label}</dt>
            <dd>{item.value}</dd>
          </div>
        ))}
      </dl>
      {run.status.known === 'FAILED' && run.errors.length === 0 && (
        <Alert status="error" title="This run failed">
          The backend did not report error details for this run.
        </Alert>
      )}
      {run.errors.length > 0 && (
        <Alert status="error" title="Processing errors">
          <ul className={styles.messageList}>
            {run.errors.map((message, index) => (
              <li key={`${String(index)}-${message}`}>{message}</li>
            ))}
          </ul>
        </Alert>
      )}
      {run.warnings.length > 0 && (
        <Alert status="warning" title="Warnings">
          <ul className={styles.messageList}>
            {run.warnings.map((message, index) => (
              <li key={`${String(index)}-${message}`}>{message}</li>
            ))}
          </ul>
        </Alert>
      )}
    </div>
  );
}
