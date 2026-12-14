import { useState } from 'react';
import { Link } from 'react-router';
import { Award, Trophy } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { Spinner } from '@/components/loaders/Spinner';
import { useStudentLevel3Result } from '@/hooks/use-level3-results';
import { studentLevel3ResultsService } from '@/services/level3-results/level3-results-service';

import { LEVEL_3_RESULTS_PATHS } from '../access';
import {
  describeResultsFailure,
  FINAL_RESULT_TEXT,
  formatPercent,
  formatScore,
  type ResultsFailure,
  saveBlob,
  WINNER_TEXT,
} from '../level3-results-model';

import styles from '../Level3Results.module.css';

/**
 * The student's Level 3 result. Before official publication the server sends only a message, and
 * that is all this page shows.
 */
export function StudentLevel3ResultPage() {
  const result = useStudentLevel3Result();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ResultsFailure | null>(null);

  const download = async () => {
    setFailure(null);
    setBusy(true);
    try {
      saveBlob(await studentLevel3ResultsService.downloadCertificate(), 'level-3-certificate.pdf');
    } catch (error) {
      setFailure(describeResultsFailure(error, 'download'));
    } finally {
      setBusy(false);
    }
  };

  const data = result.data;
  return (
    <div className={styles.page}>
      <PageHeader
        title="Level 3 result"
        description="Your in-person exam result and certificate."
      />
      {result.isPending && <Spinner label="Loading your result" />}
      {result.isError && (
        <Alert status="error" title="We couldn't load your result">
          {describeResultsFailure(result.error, 'load').message}
        </Alert>
      )}
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
        </Alert>
      )}
      {data && !data.published && (
        <Alert status="info" title="Result not published yet">
          {data.message}
        </Alert>
      )}
      {data?.published && (
        <section className={styles.section} aria-label="Result">
          <h2>{data.examName}</h2>
          <p className={styles.score}>
            {formatScore(data.score)} / {formatScore(data.maximumMarks)}
          </p>
          <dl className={styles.detail}>
            <dt>Roll number</dt>
            <dd>{data.rollNumber}</dd>
            <dt>Percentage</dt>
            <dd>{formatPercent(data.percentage)}</dd>
            <dt>Rank</dt>
            <dd>{data.rank ?? '—'}</dd>
            {data.categoryRank !== null && (
              <>
                <dt>Category rank</dt>
                <dd>{data.categoryRank}</dd>
              </>
            )}
            <dt>Result</dt>
            <dd>
              <Badge tone={FINAL_RESULT_TEXT[data.result].tone} dot>
                {FINAL_RESULT_TEXT[data.result].label}
              </Badge>
            </dd>
            {data.winnerType && (
              <>
                <dt>Position</dt>
                <dd>{WINNER_TEXT[data.winnerType]}</dd>
              </>
            )}
          </dl>
          <div className={styles.actions}>
            {data.certificateAvailable && (
              <Button
                leadingIcon={<Award aria-hidden="true" />}
                loading={busy}
                onClick={() => void download()}
              >
                Download certificate
              </Button>
            )}
            {data.examId && (
              <Link to={LEVEL_3_RESULTS_PATHS.leaderboardFor(data.examId)}>
                <Trophy aria-hidden="true" /> View the leaderboard
              </Link>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
