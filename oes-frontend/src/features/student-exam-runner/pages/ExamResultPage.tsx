import { type CSSProperties } from 'react';
import { Link, useParams } from 'react-router';
import { Hourglass, RefreshCw } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { STUDENT_EXAM_EVENT_PATHS } from '@/features/student-exam-events/access';
import { formatStudentDateTime } from '@/features/student-exam-events/student-event-model';
import { useStudentResult } from '@/hooks/use-exam-evaluation';
import { isApiError } from '@/services/api/api-error';
import { type PublishedResult, type ResultWaiting } from '@/types/exam-evaluation';

import { STUDENT_EXAM_RUNNER_PATHS } from '../paths';
import {
  barWidth,
  formatMarks,
  formatNumber,
  formatPercent,
  levelLabel,
  OUTCOME_LABEL,
  rankCards,
  rankOfText,
  rankText,
} from '../result-model';

import styles from '../ExamResult.module.css';

function Waiting({
  result,
  onRefresh,
  refreshing,
}: {
  result: ResultWaiting;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const failed = result.evaluationStatus === 'FAILED';
  return (
    <Card>
      <div className={styles.waiting} aria-live="polite">
        <Hourglass aria-hidden="true" className={styles.waitingIcon} />
        <h1>{failed ? 'Your result is delayed' : 'Your result is not ready yet'}</h1>
        {failed ? (
          <Alert status="info" title="We are looking into it">
            {result.message}
          </Alert>
        ) : (
          <p>{result.message}</p>
        )}
        {!failed && <p className={styles.muted}>This page checks again every 30 seconds.</p>}
        <p className={styles.actions}>
          <Button
            variant="secondary"
            leadingIcon={<RefreshCw aria-hidden="true" />}
            loading={refreshing}
            onClick={onRefresh}
          >
            Refresh
          </Button>
        </p>
      </div>
    </Card>
  );
}

function Published({ result }: { result: PublishedResult }) {
  const passed = result.result === 'PASS';
  const qualified = result.qualificationStatus === 'QUALIFIED';
  return (
    <>
      <Card>
        <div className={styles.scoreCard}>
          <div className={styles.scoreHeader}>
            <div className={styles.score}>
              <h1>Your result</h1>
              <p className={styles.scoreValue}>{formatMarks(result.score, result.maximumMarks)}</p>
              <p className={styles.muted}>{formatPercent(result.percentage)} of the marks</p>
            </div>
            <Badge tone={passed ? 'success' : 'error'} size="md">
              {OUTCOME_LABEL[result.result]}
            </Badge>
          </div>
          <dl className={styles.facts}>
            <div className={styles.fact}>
              <dt>Qualification</dt>
              <dd>
                {qualified ? 'Qualified' : 'Not qualified'}
                {qualified && result.nextLevel ? (
                  <span className={styles.factHint}> for {levelLabel(result.nextLevel)}</span>
                ) : null}
              </dd>
            </div>
            <div className={styles.fact}>
              <dt>Percentile</dt>
              <dd>
                {result.percentile === null ? 'Not available' : formatNumber(result.percentile)}
              </dd>
            </div>
            {result.publishedAt ? (
              <div className={styles.fact}>
                <dt>Published</dt>
                <dd>{formatStudentDateTime(result.publishedAt)}</dd>
              </div>
            ) : null}
          </dl>
        </div>
      </Card>

      <Card as="section" aria-label="Ranks" title="Your rank">
        <ul className={styles.ranks}>
          {rankCards(result.rank, result.totals).map((card) => (
            <li key={card.key} className={styles.fact}>
              <span className={styles.muted}>{card.label}</span>
              <strong>
                {rankText(card)}
                {rankOfText(card) ? (
                  <span className={styles.factHint}> {rankOfText(card)}</span>
                ) : null}
              </strong>
            </li>
          ))}
        </ul>
      </Card>

      {result.sections.length > 0 && (
        <Card as="section" aria-label="Section-wise performance" title="Section-wise performance">
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Section</th>
                  <th scope="col">Score</th>
                  <th scope="col">Percentage</th>
                  <th scope="col">Correct</th>
                  <th scope="col">Incorrect</th>
                  <th scope="col">Unanswered</th>
                </tr>
              </thead>
              <tbody>
                {result.sections.map((section) => (
                  <tr key={section.sectionId}>
                    <th scope="row">{section.name}</th>
                    <td>{formatMarks(section.score, section.maximumMarks)}</td>
                    <td>
                      <span>{formatPercent(section.percentage)}</span>
                      <span
                        className={styles.bar}
                        aria-hidden="true"
                        style={{ '--bar-width': barWidth(section.percentage) } as CSSProperties}
                      >
                        <span className={styles.barFill} />
                      </span>
                    </td>
                    <td>{section.correct}</td>
                    <td>{section.incorrect}</td>
                    <td>{section.unanswered}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}

/**
 * The student's result. Until the result is published the page only says where things stand (and
 * asks again every 30 seconds); it never shows a score before the server publishes it, and never
 * correct answers.
 */
export function ExamResultPage() {
  const { attemptId = '' } = useParams();
  const query = useStudentResult(attemptId);

  if (query.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading your result">
        <Skeleton variant="block" height="var(--space-24)" />
      </div>
    );
  }

  if (query.isError) {
    const running = isApiError(query.error) && query.error.code === 'ATTEMPT_NOT_ACTIVE';
    const missing = isApiError(query.error) && query.error.kind === 'notFound';
    return (
      <div className={styles.page}>
        <ErrorState
          title={
            running
              ? 'This exam is still in progress'
              : missing
                ? 'Result not found'
                : "We couldn't load your result"
          }
          message={
            running
              ? 'Your result is available after you submit the exam.'
              : missing
                ? 'This attempt does not exist or is not yours.'
                : 'Check your connection and try again.'
          }
          onRetry={running || missing ? undefined : () => void query.refetch()}
          retrying={query.isFetching}
        />
        <p>
          <Link
            to={
              running ? STUDENT_EXAM_RUNNER_PATHS.attempt(attemptId) : STUDENT_EXAM_EVENT_PATHS.list
            }
          >
            {running ? 'Back to the exam' : 'Go to the exam schedule'}
          </Link>
        </p>
      </div>
    );
  }

  const result = query.data;
  return (
    <div className={styles.page}>
      {result.evaluationStatus === 'COMPLETED' ? (
        <Published result={result} />
      ) : (
        <Waiting
          result={result}
          refreshing={query.isFetching}
          onRefresh={() => void query.refetch()}
        />
      )}
      <p className={styles.actions}>
        <Link to={STUDENT_EXAM_RUNNER_PATHS.receipt(attemptId)}>View receipt</Link>
        <Link to={STUDENT_EXAM_EVENT_PATHS.list}>Go to the exam schedule</Link>
      </p>
    </div>
  );
}
