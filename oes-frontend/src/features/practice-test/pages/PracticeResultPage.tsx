import { Link, useNavigate, useParams } from 'react-router';
import { History, ListChecks, RotateCcw } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { Skeleton } from '@/components/loaders/Skeleton';
import { STUDENT_RESULTS_PATH } from '@/features/student-results/paths';
import { usePracticeResult } from '@/hooks/use-practice-test';
import { type PracticeResult } from '@/types/practice-test';

import { FactList } from '../components/FactList';
import { ResultLoadError } from '../components/ResultLoadError';
import { formatMarks, formatMinSec, formatPercent, formatSubmitted } from '../practice-model';
import { usePracticePaths } from '../use-practice-paths';

import styles from '../PracticeTest.module.css';

function SectionTable({ sections }: { sections: PracticeResult['sectionPerformance'] }) {
  return (
    <Card as="section" title="Section-wise performance">
      <div className={styles.tableWrap}>
        <table className={styles.sectionTable}>
          <caption className={styles.srOnly}>Performance in each section</caption>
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
            {sections.map((section) => (
              <tr key={section.sectionId}>
                <th scope="row">{section.sectionName}</th>
                <td>
                  {formatMarks(section.score)} of {formatMarks(section.totalMarks)}
                </td>
                <td>{formatPercent(section.percentage)}</td>
                <td>{section.correctCount}</td>
                <td>{section.incorrectCount}</td>
                <td>{section.unansweredCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/**
 * The scorecard of a finished practice test. Every number is the backend's finalized result; the
 * browser calculates nothing. Nothing is shown until the backend confirms the attempt is
 * submitted, and the answer review is its own page.
 */
export function PracticeResultPage() {
  const { attemptId = '' } = useParams();
  const paths = usePracticePaths();
  const navigate = useNavigate();
  const result = usePracticeResult(attemptId);

  const heading = <PageHeader title="Practice result" />;
  // A response for another attempt (a stale one) is never shown as this attempt's result.
  const current = result.data?.attemptId === attemptId ? result.data : undefined;

  if (result.isPending || (result.data && !current)) {
    return (
      <div className={styles.page} aria-busy="true" aria-label="Loading your result">
        {heading}
        <Skeleton height="var(--size-dashboard-hero-min)" />
      </div>
    );
  }
  if (result.isError) {
    return (
      <div className={styles.page}>
        {heading}
        <ResultLoadError
          error={result.error}
          what="result"
          attemptId={attemptId}
          paths={paths}
          onRetry={() => void result.refetch()}
          retrying={result.isFetching}
        />
      </div>
    );
  }
  if (!current) return null;

  const data = current;
  return (
    <div className={styles.page}>
      <PageHeader
        title="Practice result"
        description="Practice results are for learning. They do not count toward exam rankings."
      />
      {data.autoSubmitted && (
        <Alert status="info" title="Submitted automatically">
          The time ran out, so your test was submitted for you. Questions you had not answered count
          as unanswered.
        </Alert>
      )}

      <Card as="section" title="Your scorecard">
        <div className={styles.stack}>
          <div className={styles.scoreHead}>
            <p className={styles.score}>
              <span className={styles.scoreValue}>{formatPercent(data.scorePercentage)}</span>
              <span className={styles.scoreMarks}>
                {formatMarks(data.score)} of {formatMarks(data.totalMarks)} marks
              </span>
            </p>
            <progress
              className={styles.meterLarge}
              max={100}
              value={data.scorePercentage}
              aria-label={`Score: ${formatPercent(data.scorePercentage)}`}
            />
          </div>

          <FactList
            rows={[
              ...(data.categoryName ? [{ label: 'Category', value: data.categoryName }] : []),
              { label: 'Submitted', value: formatSubmitted(data.submittedAt) },
            ]}
          />

          <dl className={styles.stats}>
            <div className={styles.stat}>
              <dt>Total questions</dt>
              <dd>{data.totalQuestions}</dd>
            </div>
            <div className={styles.stat}>
              <dt>Attempted</dt>
              <dd>{data.answeredCount}</dd>
            </div>
            <div className={styles.stat}>
              <dt>Correct</dt>
              <dd>{data.correctCount}</dd>
            </div>
            <div className={styles.stat}>
              <dt>Incorrect</dt>
              <dd>{data.incorrectCount}</dd>
            </div>
            <div className={styles.stat}>
              <dt>Unanswered</dt>
              <dd>
                {data.unansweredCount}
                {data.skippedCount > 0 && (
                  <span className={styles.statNote}> (of which {data.skippedCount} skipped)</span>
                )}
              </dd>
            </div>
            <div className={styles.stat}>
              <dt>Time taken</dt>
              <dd>{formatMinSec(data.timeTakenSeconds)}</dd>
              <dd className={styles.statNote}>of {formatMinSec(data.durationSeconds)} allowed</dd>
            </div>
          </dl>
        </div>
      </Card>

      {data.sectionPerformance.length > 0 && <SectionTable sections={data.sectionPerformance} />}

      <div className={styles.actions}>
        <Button
          leadingIcon={<ListChecks aria-hidden="true" />}
          onClick={() => {
            void navigate(paths.review(attemptId));
          }}
        >
          Review answers
        </Button>
        {!paths.isPublic && (
          <Link to={STUDENT_RESULTS_PATH}>
            <History aria-hidden="true" /> Practice history
          </Link>
        )}
        <Link to={paths.home}>
          <RotateCcw aria-hidden="true" /> Practice again
        </Link>
        {paths.isPublic ? (
          <Link to={ROUTES.REGISTER}>Create a student account</Link>
        ) : (
          <Link to={ROUTES.DASHBOARD}>Back to dashboard</Link>
        )}
      </div>
    </div>
  );
}
