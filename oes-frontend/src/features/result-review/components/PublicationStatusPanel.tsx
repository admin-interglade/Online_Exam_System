import { CalendarX, RefreshCw } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import {
  type FilterOption,
  type Publication,
  type PublicationStatusView,
} from '@/types/result-review';

import {
  describeFailure,
  formatCount,
  formatWhen,
  LEADERBOARD_STEP_LABELS,
  PUBLICATION_STATUS_LABELS,
  PUBLICATION_STATUS_TONES,
  SCOPE_LABELS,
} from '../review-model';

import styles from '../ResultReview.module.css';

interface PublicationStatusPanelProps {
  readonly status: PublicationStatusView | undefined;
  readonly loading: boolean;
  readonly error: unknown;
  readonly refreshing: boolean;
  readonly categories: readonly FilterOption[] | null;
  readonly timeZone: string;
  readonly canCancel: boolean;
  readonly cancelling: boolean;
  readonly onRefresh: () => void;
  readonly onCancelSchedule: () => void;
}

function scopeText(publication: Publication, categories: readonly FilterOption[] | null) {
  if (publication.scope !== 'CATEGORY') return SCOPE_LABELS.ALL;
  const names = publication.categoryIds.map(
    (id) => categories?.find((category) => category.id === id)?.name ?? id,
  );
  return `Categories: ${names.join(', ')}`;
}

/** Screen E: the latest publication, a pending schedule, totals and earlier versions. */
export function PublicationStatusPanel({
  status,
  loading,
  error,
  refreshing,
  categories,
  timeZone,
  canCancel,
  cancelling,
  onRefresh,
  onCancelSchedule,
}: PublicationStatusPanelProps) {
  const refresh = (
    <Button
      variant="secondary"
      size="sm"
      leadingIcon={<RefreshCw aria-hidden="true" />}
      loading={refreshing}
      onClick={onRefresh}
    >
      Refresh
    </Button>
  );

  return (
    <Card as="section" title="Publication status" aria-label="Publication status" actions={refresh}>
      {loading ? (
        <Skeleton height="calc(var(--size-control-lg) * 3)" />
      ) : error || !status ? (
        <ErrorState
          title="Publication status unavailable"
          message={describeFailure(error, 'load').message}
          retrying={refreshing}
          onRetry={onRefresh}
        />
      ) : (
        <div className={styles.column}>
          <CurrentPublication
            publication={status.current}
            categories={categories}
            timeZone={timeZone}
          />

          {status.scheduled && (
            <Alert
              status="info"
              title="Scheduled publication"
              action={
                canCancel ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    leadingIcon={<CalendarX aria-hidden="true" />}
                    loading={cancelling}
                    onClick={onCancelSchedule}
                  >
                    Cancel schedule
                  </Button>
                ) : undefined
              }
            >
              {scopeText(status.scheduled, categories)} on{' '}
              {formatWhen(status.scheduled.scheduledAt, timeZone)}. Readiness is checked again when
              it runs.
            </Alert>
          )}

          <dl className={styles.facts}>
            <div>
              <dt>Published results</dt>
              <dd>{formatCount(status.totals.publishedCount)}</dd>
            </div>
            <div>
              <dt>Eligible results</dt>
              <dd>{formatCount(status.totals.eligibleCount)}</dd>
            </div>
            <div>
              <dt>Withheld</dt>
              <dd>{formatCount(status.totals.withheldCount)}</dd>
            </div>
            <div>
              <dt>Disqualified</dt>
              <dd>{formatCount(status.totals.disqualifiedCount)}</dd>
            </div>
          </dl>

          {status.history.length > 0 && (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <caption className={styles.visuallyHidden}>Publication history</caption>
                <thead>
                  <tr>
                    <th scope="col">Version</th>
                    <th scope="col">Status</th>
                    <th scope="col">Scope</th>
                    <th scope="col">When</th>
                    <th scope="col" className={styles.end}>
                      Published
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {status.history.map((publication, index) => (
                    <tr key={publication.publicationId ?? String(index)}>
                      <td>
                        {publication.publicationVersion === null
                          ? '—'
                          : `v${String(publication.publicationVersion)}`}
                      </td>
                      <td>
                        <Badge tone={PUBLICATION_STATUS_TONES[publication.status]} size="sm">
                          {PUBLICATION_STATUS_LABELS[publication.status]}
                        </Badge>
                      </td>
                      <td>{scopeText(publication, categories)}</td>
                      <td>
                        {formatWhen(publication.publishedAt ?? publication.scheduledAt, timeZone)}
                      </td>
                      <td className={styles.end}>{formatCount(publication.publishedCount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function CurrentPublication({
  publication,
  categories,
  timeZone,
}: {
  readonly publication: Publication;
  readonly categories: readonly FilterOption[] | null;
  readonly timeZone: string;
}) {
  if (publication.status === 'NOT_PUBLISHED') {
    return <p className={styles.muted}>No result of this exam has been published yet.</p>;
  }
  return (
    <div className={styles.column}>
      <div className={styles.row}>
        <Badge tone={PUBLICATION_STATUS_TONES[publication.status]}>
          {PUBLICATION_STATUS_LABELS[publication.status]}
        </Badge>
        {publication.publicationVersion !== null && (
          <span className={styles.muted}>Version {String(publication.publicationVersion)}</span>
        )}
        <span className={styles.muted}>{scopeText(publication, categories)}</span>
      </div>
      {publication.failure && (
        <Alert status="error" title="The publication did not run">
          {publication.failure.message}
        </Alert>
      )}
      <dl className={styles.facts}>
        <div>
          <dt>{publication.status === 'SCHEDULED' ? 'Scheduled for' : 'Published at'}</dt>
          <dd>
            {formatWhen(
              publication.status === 'SCHEDULED'
                ? publication.scheduledAt
                : publication.publishedAt,
              timeZone,
            )}
          </dd>
        </div>
        <div>
          <dt>Results in this version</dt>
          <dd>{formatCount(publication.publishedCount)}</dd>
        </div>
        <div>
          <dt>Leaderboard</dt>
          <dd>
            {LEADERBOARD_STEP_LABELS[publication.leaderboard.status]}
            {publication.leaderboard.rankingVersion !== null
              ? ` (version ${String(publication.leaderboard.rankingVersion)})`
              : ''}
          </dd>
        </div>
        <div>
          <dt>Student notifications</dt>
          <dd>
            {formatCount(publication.notifications.sent)} sent
            {publication.notifications.pending > 0
              ? `, ${formatCount(publication.notifications.pending)} pending`
              : ''}
          </dd>
        </div>
      </dl>
      {publication.leaderboard.status === 'FAILED' && (
        <Alert status="warning" title="Leaderboard not updated">
          The results are published, but the leaderboard could not be updated. Update it from the
          leaderboard screen.
        </Alert>
      )}
    </div>
  );
}
