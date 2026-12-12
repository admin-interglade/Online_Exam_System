import { CircleAlert, CircleCheck, CircleX, LoaderCircle, MinusCircle } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { type TechnicalRequirements } from '@/types/exam-eligibility';
import { type Tone } from '@/types/ui';

import { isMandatory } from '../system-check/aggregate';
import { CHECK_TITLES, type CheckRow, type SystemCheckStatus } from '../system-check/types';
import { type SystemCheckState } from '../system-check/use-system-check';

import styles from '../ExamStart.module.css';

const STATUS_TEXT: Readonly<Record<SystemCheckStatus, { label: string; tone: Tone }>> = {
  CHECKING: { label: 'Checking…', tone: 'info' },
  PASSED: { label: 'Passed', tone: 'success' },
  WARNING: { label: 'Warning', tone: 'warning' },
  FAILED: { label: 'Failed', tone: 'error' },
  NOT_REQUIRED: { label: 'Not required', tone: 'neutral' },
};

function StatusIcon({ status }: { status: SystemCheckStatus }) {
  switch (status) {
    case 'PASSED':
      return <CircleCheck aria-hidden="true" />;
    case 'WARNING':
      return <CircleAlert aria-hidden="true" />;
    case 'FAILED':
      return <CircleX aria-hidden="true" />;
    case 'NOT_REQUIRED':
      return <MinusCircle aria-hidden="true" />;
    default:
      return <LoaderCircle aria-hidden="true" />;
  }
}

export interface SystemCheckPanelProps {
  state: SystemCheckState;
  requirements: TechnicalRequirements;
}

/**
 * The system compatibility check as a table: Check, Status (icon and text, never colour alone)
 * and Action (what to do when it did not pass). What counts as good enough comes from the exam's
 * technical requirements; the browser only measures.
 */
export function SystemCheckPanel({ state, requirements }: SystemCheckPanelProps) {
  const { rows, summary, running, logNote, fullscreenPending } = state;
  const busy = running || fullscreenPending;
  const retryable = (row: CheckRow) =>
    row.check !== 'FULLSCREEN' && (row.status === 'FAILED' || row.status === 'WARNING');
  const canEnterFullscreen = (row: CheckRow) =>
    row.check === 'FULLSCREEN' &&
    requirements.fullscreen !== 'NOT_REQUIRED' &&
    row.status !== 'CHECKING' &&
    row.status !== 'PASSED' &&
    row.message !== 'Your browser does not allow fullscreen.';
  const headline = running
    ? 'Checking your system…'
    : summary.canProceed
      ? summary.warnings.length > 0
        ? 'Your system can run the exam, with warnings.'
        : 'Your system can run the exam.'
      : 'Your system does not meet every requirement yet.';
  return (
    <Card
      as="section"
      title="System compatibility check"
      description="Checks run in your browser against what this exam needs."
    >
      <div className={styles.consent}>
        <p role="status" aria-live="polite" className={styles.strong}>
          {headline}
        </p>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <caption className="srOnly">System checks and their results</caption>
            <thead>
              <tr>
                <th scope="col">Check</th>
                <th scope="col">Status</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const status = STATUS_TEXT[row.status];
                return (
                  <tr key={row.check} data-check={row.check}>
                    <th scope="row">
                      {CHECK_TITLES[row.check]}
                      <span className={styles.muted}>
                        {isMandatory(row.check, requirements) ? ' (required)' : ' (optional)'}
                      </span>
                    </th>
                    <td>
                      <span className={styles.statusCell}>
                        <Badge tone={status.tone} icon={<StatusIcon status={row.status} />}>
                          {status.label}
                        </Badge>
                        <span>{row.message}</span>
                      </span>
                    </td>
                    <td>
                      <span className={styles.statusCell}>
                        {row.action && <span>{row.action}</span>}
                        <span className={styles.actions}>
                          {retryable(row) && (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={busy}
                              onClick={() => {
                                state.retry(row.check);
                              }}
                            >
                              Retry {CHECK_TITLES[row.check].toLowerCase()}
                            </Button>
                          )}
                          {canEnterFullscreen(row) && (
                            <Button
                              variant="secondary"
                              size="sm"
                              loading={fullscreenPending}
                              disabled={busy}
                              onClick={state.enterFullscreen}
                            >
                              Enter fullscreen
                            </Button>
                          )}
                        </span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {logNote && <p className={styles.note}>{logNote}</p>}
        <div className={styles.actions}>
          <Button variant="secondary" disabled={busy} onClick={state.runAll}>
            Run checks again
          </Button>
        </div>
      </div>
    </Card>
  );
}
