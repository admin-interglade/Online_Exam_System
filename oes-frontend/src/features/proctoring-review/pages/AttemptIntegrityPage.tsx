import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Play } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { StatCard } from '@/components/common/StatCard';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Textarea } from '@/components/inputs/Textarea';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useAccess } from '@/hooks/use-access';
import { useNotify } from '@/hooks/use-notify';
import { useAttemptIntegrity, useResumePausedAttempt } from '@/hooks/use-proctoring-review';
import { normalizeApiError } from '@/services/api/api-error';
import { type AttemptIntegrity } from '@/types/proctoring-review';

import { PROCTORING_REVIEW_ACT, PROCTORING_REVIEW_PATHS } from '../access';
import {
  dateTime,
  duration,
  evaluationText,
  eventLabel,
  RULE_ACTION_LABEL,
  scoreTone,
  skipText,
} from '../review-model';

import styles from '../ProctoringReview.module.css';

const SOURCE_TEXT = {
  TEMPLATE_RULES: "The exam template's violation rules",
  PROCTORING_POLICY: 'The simple proctoring policy',
} as const;

function ResumeCard({ attemptId }: { attemptId: string }) {
  const notify = useNotify();
  const resume = useResumePausedAttempt(attemptId);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const tooShort = reason.trim().length < 3;
  return (
    <Card as="section" aria-label="Let the exam continue" title="Let the exam continue">
      <div className={styles.column}>
        <p className={styles.muted}>
          The student gets back the time the exam was paused. The reason is kept in the audit log.
        </p>
        <Textarea
          label="Reason"
          required
          maxLength={500}
          value={reason}
          error={error ?? undefined}
          onChange={(event) => {
            setReason(event.target.value);
            setError(null);
          }}
        />
        <div>
          <Button
            leadingIcon={<Play aria-hidden="true" />}
            loading={resume.isPending}
            onClick={() => {
              if (tooShort) {
                setError('Enter a reason of at least 3 characters.');
                return;
              }
              resume.mutate(reason.trim(), {
                onSuccess: (result) => {
                  setReason('');
                  notify.success(
                    `The exam continues. ${duration(result.pausedSeconds)} were given back.`,
                    {
                      title: 'Exam resumed',
                    },
                  );
                },
                onError: (failure) => {
                  const api = normalizeApiError(failure);
                  setError(
                    api.code === 'ATTEMPT_NOT_PAUSED'
                      ? 'This attempt is no longer paused.'
                      : 'The exam could not be resumed. Please try again.',
                  );
                },
              });
            }}
          >
            Resume the exam
          </Button>
        </div>
      </div>
    </Card>
  );
}

function IntegrityView({ integrity }: { integrity: AttemptIntegrity }) {
  const can = useAccess();
  return (
    <>
      <div className={styles.counters} role="group" aria-label="Integrity">
        <StatCard
          label="Integrity score"
          value={`${String(integrity.integrityScore)} / ${String(integrity.initialScore)}`}
          tone={scoreTone(integrity.integrityScore)}
          highlighted={integrity.integrityScore < 50}
        />
        <StatCard label="Violations" value={String(integrity.violationCount)} />
        <StatCard
          label="Review"
          value={integrity.reviewStatus === 'FLAGGED' ? 'Flagged' : 'Not flagged'}
          hint={integrity.flaggedAt ? `Since ${dateTime(integrity.flaggedAt)}` : undefined}
          tone={integrity.reviewStatus === 'FLAGGED' ? 'warning' : 'neutral'}
        />
        <StatCard label="Pauses" value={String(integrity.pauseCount)} />
      </div>

      {integrity.paused ? (
        <Alert status="error" title="This exam is paused">
          {integrity.paused.reason ?? 'A proctoring rule paused the exam.'} Paused since{' '}
          {dateTime(integrity.paused.since)}; the student's time is frozen.
        </Alert>
      ) : null}
      {integrity.paused && can(PROCTORING_REVIEW_ACT) ? (
        <ResumeCard attemptId={integrity.attemptId} />
      ) : null}

      <Card as="section" aria-label="Rule evaluations" title="Rule evaluations">
        <p className={styles.muted}>Rules: {SOURCE_TEXT[integrity.rulesSource]}.</p>
        {integrity.evaluations.length === 0 ? (
          <p>No threshold has been reached.</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Reached</th>
                  <th scope="col">Action</th>
                  <th scope="col">Outcome</th>
                  <th scope="col">Score after</th>
                </tr>
              </thead>
              <tbody>
                {integrity.evaluations.map((evaluation) => (
                  <tr key={evaluation.id}>
                    <td>{dateTime(evaluation.evaluatedAt)}</td>
                    <td>{evaluationText(evaluation)}</td>
                    <td>{RULE_ACTION_LABEL[evaluation.action]}</td>
                    <td>
                      {evaluation.outcome === 'APPLIED' ? (
                        <Badge tone="success">Applied</Badge>
                      ) : (
                        <span className={styles.muted}>{skipText(evaluation.outcomeReason)}</span>
                      )}
                    </td>
                    <td>{String(evaluation.scoreAfter)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card as="section" aria-label="Recorded events" title="Recorded events">
        {integrity.eventCounts.length === 0 ? (
          <p>No proctoring events were recorded.</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Event</th>
                  <th scope="col">Count</th>
                  <th scope="col">Weight</th>
                  <th scope="col">Violation</th>
                </tr>
              </thead>
              <tbody>
                {integrity.eventCounts.map((entry) => (
                  <tr key={entry.eventType}>
                    <td>{eventLabel(entry.eventType)}</td>
                    <td>{String(entry.count)}</td>
                    <td>{String(entry.weight)}</td>
                    <td>{entry.countsAsViolation ? 'Yes' : 'No'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

/** One attempt's integrity score, rule evaluations and, when paused, the way to resume it. */
export function AttemptIntegrityPage() {
  const { attemptId = '' } = useParams();
  const integrity = useAttemptIntegrity(attemptId);
  const notFound = integrity.isError && normalizeApiError(integrity.error).kind === 'notFound';
  return (
    <div className={styles.page}>
      <PageHeader
        title={
          integrity.data ? integrity.data.studentName || 'Attempt integrity' : 'Attempt integrity'
        }
        description={integrity.data?.examTitle}
        actions={
          <Link to={PROCTORING_REVIEW_PATHS.queue} className={styles.inline}>
            <ArrowLeft aria-hidden="true" /> Back to the review list
          </Link>
        }
      />
      {integrity.isPending ? (
        <Skeleton variant="block" height="var(--space-16)" />
      ) : integrity.isError ? (
        <ErrorState
          title={notFound ? 'This attempt was not found' : 'The attempt could not be loaded'}
          message={notFound ? 'It may belong to another organization.' : 'Please try again.'}
          {...(notFound ? {} : { onRetry: () => void integrity.refetch() })}
        />
      ) : (
        <IntegrityView integrity={integrity.data} />
      )}
    </div>
  );
}
