import { Link } from 'react-router';
import { ArrowRight } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { CtaLink } from '@/components/buttons/CtaLink';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { STUDENT_EXAM_START_PATHS } from '@/features/student-exam-start/paths';
import { formatWindow } from '@/features/student-level-2/level-model';
import { useReattemptEligibility } from '@/hooks/use-exam-evaluation';
import { type ReattemptEligibility } from '@/types/exam-evaluation';

import { STUDENT_EXAM_RESULT_PATHS } from '../paths';
import { formatFee } from '../result-model';

import styles from '../StudentResult.module.css';

function feeText(fee: NonNullable<ReattemptEligibility['fee']>): string {
  if (!fee.required) return 'No fee';
  const amount = formatFee(fee.amount, fee.currency);
  return fee.paid ? `${amount} (paid)` : amount;
}

function Eligibility({ data }: { data: ReattemptEligibility }) {
  const { exam, attempts, fee } = data;
  const resume = data.reason === 'ATTEMPT_IN_PROGRESS';
  return (
    <Card>
      <div className={styles.summary}>
        <div className={styles.summaryHeader}>
          <div className={styles.title}>
            <h1>Register for re-attempt</h1>
            {exam ? (
              <p className={styles.muted}>
                {exam.name} · {exam.levelName}
              </p>
            ) : null}
          </div>
          <Badge tone={data.eligible ? 'success' : 'neutral'} size="md">
            {data.eligible ? 'Eligible' : 'Not available'}
          </Badge>
        </div>

        <Alert status={data.eligible ? 'success' : 'info'}>{data.message}</Alert>

        {exam ? (
          <dl className={styles.facts} aria-label="Re-attempt details">
            <div className={styles.fact}>
              <dt>Exam cycle</dt>
              <dd>{exam.examCycle ?? 'Current cycle'}</dd>
            </div>
            {exam.startsAt && exam.endsAt ? (
              <div className={styles.fact}>
                <dt>Exam window</dt>
                <dd>{formatWindow(exam.startsAt, exam.endsAt)}</dd>
              </div>
            ) : null}
            {attempts ? (
              <div className={styles.fact}>
                <dt>Attempts left</dt>
                <dd>
                  {attempts.remaining}
                  <span className={styles.factHint}>
                    {' '}
                    ({attempts.used} of {attempts.max} used)
                  </span>
                </dd>
              </div>
            ) : null}
            {fee ? (
              <div className={styles.fact}>
                <dt>Re-attempt fee</dt>
                <dd>{feeText(fee)}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}

        <div className={styles.actions}>
          {exam && (data.eligible || resume) ? (
            <CtaLink
              to={STUDENT_EXAM_START_PATHS.detail(exam.examId)}
              trailingIcon={<ArrowRight aria-hidden="true" />}
            >
              {resume
                ? 'Open the exam'
                : fee?.required && !fee.paid
                  ? 'Continue to payment'
                  : 'Continue to the exam'}
            </CtaLink>
          ) : null}
          <Link to={STUDENT_EXAM_RESULT_PATHS.dashboard}>Back to Dashboard</Link>
        </div>
      </div>
    </Card>
  );
}

/**
 * Re-attempt registration for a non-qualified Level 1 result: shows the backend's eligibility,
 * the exam cycle and the applicable fee, then hands over to the exam details page, where the fee
 * is paid and the attempt started (every rule is checked again there).
 */
export function ReattemptPage() {
  const query = useReattemptEligibility();
  if (query.isPending) {
    return (
      <div
        className={styles.page}
        aria-busy="true"
        aria-label="Checking your re-attempt eligibility"
      >
        <Skeleton variant="block" height="var(--space-24)" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className={styles.page}>
        <ErrorState
          title="We couldn't check your re-attempt eligibility"
          message="Check your connection and try again."
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </div>
    );
  }
  return (
    <div className={styles.page}>
      <Eligibility data={query.data} />
    </div>
  );
}
