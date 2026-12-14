import { useState } from 'react';
import { Link } from 'react-router';
import { ShieldCheck } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Select } from '@/components/inputs/Select';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useReviewQueue } from '@/hooks/use-proctoring-review';
import { REVIEW_QUEUE_FILTERS, type ReviewQueueFilter } from '@/types/proctoring-review';

import { PROCTORING_REVIEW_PATHS } from '../access';
import { dateTime, scoreTone } from '../review-model';

import styles from '../ProctoringReview.module.css';

const FILTER_LABEL: Readonly<Record<ReviewQueueFilter, string>> = {
  ALL: 'Flagged or paused',
  FLAGGED: 'Flagged for review',
  PAUSED: 'Paused, waiting for a reviewer',
};

/**
 * Attempts that a proctoring rule flagged for review or paused (docs/proctoring-rules-api.md).
 * The list refreshes by itself, since a paused student is waiting.
 */
export function ReviewQueuePage() {
  const [filter, setFilter] = useState<ReviewQueueFilter>('ALL');
  const [page, setPage] = useState(1);
  const queue = useReviewQueue(filter, page);

  return (
    <div className={styles.page}>
      <PageHeader
        title="Proctoring review"
        description="Attempts flagged by the violation rules, and paused attempts waiting for a decision. Automated signals are for review, never proof of misconduct."
      />
      <div className={styles.filters}>
        <Select
          label="Show"
          options={REVIEW_QUEUE_FILTERS.map((value) => ({ value, label: FILTER_LABEL[value] }))}
          value={filter}
          onChange={(value) => {
            if (value === null) return;
            setFilter(value as ReviewQueueFilter);
            setPage(1);
          }}
        />
      </div>
      <Card as="section" aria-label="Attempts to review">
        {queue.isPending ? (
          <Skeleton variant="block" height="var(--space-16)" />
        ) : queue.isError ? (
          <ErrorState
            title="The review list could not be loaded"
            message="Please try again."
            onRetry={() => void queue.refetch()}
            retrying={queue.isFetching}
          />
        ) : queue.data.items.length === 0 ? (
          <EmptyState
            icon={ShieldCheck}
            title="Nothing to review"
            description="No attempt is flagged or paused right now."
          />
        ) : (
          <>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">Student</th>
                    <th scope="col">Exam</th>
                    <th scope="col">Integrity score</th>
                    <th scope="col">State</th>
                    <th scope="col">Actions applied</th>
                    <th scope="col">Since</th>
                  </tr>
                </thead>
                <tbody>
                  {queue.data.items.map((item) => (
                    <tr key={item.attemptId}>
                      <td>
                        <Link to={PROCTORING_REVIEW_PATHS.attempt(item.attemptId)}>
                          {item.studentName || 'Student'}
                        </Link>
                      </td>
                      <td>{item.examTitle}</td>
                      <td>
                        <Badge tone={scoreTone(item.integrityScore)}>
                          {String(item.integrityScore)} / 100
                        </Badge>
                      </td>
                      <td>
                        <div className={styles.inline}>
                          {item.paused ? <Badge tone="error">Paused</Badge> : null}
                          {item.reviewStatus === 'FLAGGED' ? (
                            <Badge tone="warning">Flagged</Badge>
                          ) : null}
                        </div>
                      </td>
                      <td>{String(item.appliedActions)}</td>
                      <td>{dateTime(item.paused?.since ?? item.flaggedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={queue.data.page.page}
              pageSize={queue.data.page.pageSize}
              totalItems={queue.data.page.totalItems}
              onPageChange={setPage}
            />
          </>
        )}
      </Card>
    </div>
  );
}
