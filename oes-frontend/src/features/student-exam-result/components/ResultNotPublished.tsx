import { Hourglass, RefreshCw } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { CtaLink } from '@/components/buttons/CtaLink';
import { Card } from '@/components/common/Card';

import { STUDENT_EXAM_RESULT_PATHS } from '../paths';

import styles from '../StudentResult.module.css';

/**
 * The result is not published yet. Nothing of it is shown: no marks, percentage, percentile,
 * rank, qualification or section analysis (the API sends none).
 */
export function ResultNotPublished({
  onCheckAgain,
  checking,
}: {
  onCheckAgain: () => void;
  checking: boolean;
}) {
  return (
    <Card>
      <div className={styles.notice} aria-live="polite">
        <Hourglass aria-hidden="true" className={styles.noticeIcon} />
        <h1>Your result has not been published yet.</h1>
        <p className={styles.muted}>
          Results appear here once the organization officially publishes them.
        </p>
        <div className={styles.actions}>
          <CtaLink to={STUDENT_EXAM_RESULT_PATHS.dashboard}>Back to Dashboard</CtaLink>
          <Button
            variant="secondary"
            leadingIcon={<RefreshCw aria-hidden="true" />}
            loading={checking}
            onClick={onCheckAgain}
          >
            Check again
          </Button>
        </div>
      </div>
    </Card>
  );
}
