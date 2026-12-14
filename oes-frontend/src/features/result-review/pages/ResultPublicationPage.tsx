import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, CalendarClock, Send } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useAccess } from '@/hooks/use-access';
import { useSchedulingOptions } from '@/hooks/use-exam-scheduling';
import { useNotify } from '@/hooks/use-notify';
import {
  useCancelPublicationSchedule,
  usePublicationReadiness,
  usePublicationStatus,
  usePublishResults,
  useReviewOptions,
  useReviewSummary,
} from '@/hooks/use-result-review';
import { normalizeApiError } from '@/services/api/api-error';
import { type Publication, type PublicationScope } from '@/types/result-review';

import { RESULT_REVIEW_MANAGE } from '../access';
import { PublicationConfirmationDialog } from '../components/PublicationConfirmationDialog';
import {
  PublicationScheduleForm,
  type PublicationTiming,
} from '../components/PublicationScheduleForm';
import { PublicationScopeSelector } from '../components/PublicationScopeSelector';
import { PublicationStatusPanel } from '../components/PublicationStatusPanel';
import { RESULT_REVIEW_PATHS } from '../paths';
import {
  describeFailure,
  formatCount,
  formatWhen,
  refusedField,
  type ReviewFailure,
  scheduleInstant,
  type ScheduleValues,
  STAGE_LABELS,
  STAGE_TONES,
} from '../review-model';

import styles from '../ResultReview.module.css';

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function successMessage(publication: Publication, timeZone: string): string {
  if (publication.status === 'SCHEDULED') {
    return `Publication scheduled for ${formatWhen(publication.scheduledAt, timeZone)}.`;
  }
  if (publication.alreadyPublished) {
    return 'Nothing new to publish: every eligible result in this scope is already published.';
  }
  return `Version ${String(publication.publicationVersion ?? '')} published: ${formatCount(publication.publishedCount)} results. Students are being notified.`;
}

/**
 * Admin → Exams → Results → Publish (screens D and E): choose the scope and the time, see what
 * the server says about readiness, confirm, then follow the publication status.
 */
export function ResultPublicationPage() {
  const { examId = '' } = useParams();
  const can = useAccess();
  const manage = can(RESULT_REVIEW_MANAGE);
  const notify = useNotify();
  const summary = useReviewSummary(examId);
  const options = useReviewOptions(examId);
  const schedulingOptions = useSchedulingOptions();
  const status = usePublicationStatus(examId);
  const publish = usePublishResults(examId);
  const cancel = useCancelPublicationSchedule(examId);

  const [scope, setScope] = useState<PublicationScope>('ALL');
  const [categoryIds, setCategoryIds] = useState<readonly string[]>([]);
  const [timing, setTiming] = useState<PublicationTiming>('NOW');
  const [schedule, setSchedule] = useState<ScheduleValues>({ date: null, time: null });
  const [showErrors, setShowErrors] = useState(false);
  const [confirming, setConfirming] = useState<string | null | false>(false);
  const [cancelling, setCancelling] = useState(false);
  const [failure, setFailure] = useState<ReviewFailure | null>(null);
  const readiness = usePublicationReadiness(examId, scope, categoryIds);

  const timeZone = schedulingOptions.data?.timeZone ?? browserZone();
  const categories = options.data?.categories ?? null;
  const busy = publish.isPending || cancel.isPending;

  const back = (
    <Link className={styles.back} to={RESULT_REVIEW_PATHS.review(examId)}>
      <ArrowLeft aria-hidden="true" /> Result review
    </Link>
  );

  if (summary.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        {back}
        <Skeleton height="calc(var(--size-control-lg) * 6)" />
      </div>
    );
  }
  if (summary.isError) {
    const loadFailure = describeFailure(summary.error, 'load');
    return (
      <div className={styles.page}>
        {back}
        <ErrorState
          title={loadFailure.title}
          message={loadFailure.message}
          retrying={summary.isFetching}
          onRetry={
            normalizeApiError(summary.error).isClientError
              ? undefined
              : () => void summary.refetch()
          }
        />
      </div>
    );
  }

  const exam = summary.data;
  const categoryMissing = scope === 'CATEGORY' && categoryIds.length === 0;
  const instant =
    timing === 'SCHEDULED' ? scheduleInstant(schedule, timeZone) : { iso: null, problem: null };
  const ready = readiness.data?.ready === true && !readiness.isPlaceholderData;
  const scheduledAlready = readiness.data?.scheduled ?? null;
  const scheduleBlocked = timing === 'SCHEDULED' && scheduledAlready !== null;
  const canSubmit =
    manage &&
    !busy &&
    !categoryMissing &&
    ready &&
    !readiness.isFetching &&
    !scheduleBlocked &&
    (timing === 'NOW' || schedulingOptions.data !== undefined);

  const start = () => {
    setShowErrors(true);
    setFailure(null);
    if (categoryMissing || instant.problem) return;
    setConfirming(instant.iso);
  };

  const runPublish = async () => {
    const publishAt = confirming || null;
    const publication = await publish.mutateAsync({ scope, categoryIds, publishAt });
    setConfirming(false);
    setShowErrors(false);
    notify.success(successMessage(publication, timeZone));
  };

  const runCancel = async () => {
    await cancel.mutateAsync();
    setCancelling(false);
    notify.success('The scheduled publication was cancelled.');
  };

  return (
    <div className={styles.page}>
      {back}
      <PageHeader
        title="Publish results"
        description={`${exam.examTitle} · ${exam.levelName}${exam.examCycle ? ` · exam cycle ${exam.examCycle}` : ''}`}
      />
      <div className={styles.row}>
        <span className={styles.muted}>Stage:</span>
        <Badge tone={STAGE_TONES[exam.stage]}>{STAGE_LABELS[exam.stage]}</Badge>
      </div>

      {failure && (
        <Alert status="error" title={failure.title} onDismiss={() => setFailure(null)}>
          {failure.message}
          {failure.issues.length > 0 && (
            <ul className={styles.blockers}>
              {failure.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}

      <div className={styles.split}>
        <Card as="section" title="Publication" aria-label="Publication">
          <div className={styles.column}>
            <PublicationScopeSelector
              scope={scope}
              categoryIds={categoryIds}
              categories={categories}
              disabled={!manage || busy}
              categoryError={
                (showErrors && categoryMissing) || refusedField(publish.error, 'categoryIds')
                  ? 'Choose at least one category.'
                  : undefined
              }
              onChange={(nextScope, nextIds) => {
                setScope(nextScope);
                setCategoryIds(nextIds);
              }}
            />
            <PublicationScheduleForm
              timing={timing}
              values={schedule}
              timeZone={timeZone}
              disabled={!manage || busy}
              error={
                showErrors && instant.problem
                  ? instant.problem
                  : refusedField(publish.error, 'publishAt')
                    ? 'The server did not accept this time. Choose a later one within 90 days.'
                    : undefined
              }
              onTimingChange={setTiming}
              onChange={setSchedule}
            />
            {scheduleBlocked && (
              <p className={styles.muted}>
                A publication is already scheduled for{' '}
                {formatWhen(scheduledAlready.scheduledAt, timeZone)}. Cancel it before scheduling
                another.
              </p>
            )}
            {manage ? (
              <div className={styles.actions}>
                <Button
                  leadingIcon={
                    timing === 'SCHEDULED' ? (
                      <CalendarClock aria-hidden="true" />
                    ) : (
                      <Send aria-hidden="true" />
                    )
                  }
                  loading={publish.isPending}
                  disabled={!canSubmit}
                  onClick={start}
                >
                  {timing === 'SCHEDULED' ? 'Schedule publication' : 'Publish results'}
                </Button>
              </div>
            ) : (
              <p className={styles.muted}>
                You can view the readiness and status. Publishing needs the results publishing
                permission.
              </p>
            )}
          </div>
        </Card>

        <Card as="section" title="Readiness" aria-label="Readiness">
          {categoryMissing ? (
            <p className={styles.muted}>
              Choose categories to check whether they can be published.
            </p>
          ) : readiness.isPending ? (
            <Skeleton height="calc(var(--size-control-lg) * 3)" />
          ) : readiness.isError ? (
            <ErrorState
              title="Readiness unavailable"
              message={describeFailure(readiness.error, 'load').message}
              retrying={readiness.isFetching}
              onRetry={() => void readiness.refetch()}
            />
          ) : (
            <div className={styles.column} aria-busy={readiness.isFetching}>
              <div className={styles.row}>
                <Badge tone={readiness.data.ready ? 'success' : 'warning'}>
                  {readiness.data.ready ? 'Ready to publish' : 'Not ready'}
                </Badge>
                {readiness.isFetching && <span className={styles.muted}>Checking…</span>}
              </div>
              {readiness.data.blockers.length > 0 && (
                <ul className={styles.blockers} aria-label="Blocking reasons">
                  {readiness.data.blockers.map((blocker) => (
                    <li key={blocker}>{blocker}</li>
                  ))}
                </ul>
              )}
              <dl className={styles.facts}>
                <div>
                  <dt>To publish</dt>
                  <dd>{formatCount(readiness.data.counts.toPublish)}</dd>
                </div>
                <div>
                  <dt>Already published</dt>
                  <dd>{formatCount(readiness.data.counts.alreadyPublished)}</dd>
                </div>
                <div>
                  <dt>Pending review</dt>
                  <dd>{formatCount(readiness.data.counts.pendingReview)}</dd>
                </div>
                <div>
                  <dt>Pending evaluation</dt>
                  <dd>{formatCount(readiness.data.counts.pendingEvaluation)}</dd>
                </div>
                <div>
                  <dt>Withheld</dt>
                  <dd>{formatCount(readiness.data.counts.withheld)}</dd>
                </div>
                <div>
                  <dt>Disqualified</dt>
                  <dd>{formatCount(readiness.data.counts.disqualified)}</dd>
                </div>
              </dl>
            </div>
          )}
        </Card>
      </div>

      <PublicationStatusPanel
        status={status.data}
        loading={status.isPending}
        error={status.error}
        refreshing={status.isFetching}
        categories={categories}
        timeZone={timeZone}
        canCancel={manage}
        cancelling={cancel.isPending}
        onRefresh={() => {
          void status.refetch();
          void readiness.refetch();
        }}
        onCancelSchedule={() => setCancelling(true)}
      />

      <PublicationConfirmationDialog
        open={confirming !== false}
        readiness={readiness.data ?? null}
        categories={categories}
        publishAt={confirming || null}
        timeZone={timeZone}
        onConfirm={runPublish}
        onCancel={() => setConfirming(false)}
        onError={(error) => {
          setConfirming(false);
          setFailure(describeFailure(error, timing === 'SCHEDULED' ? 'schedule' : 'publish'));
        }}
      />
      <ConfirmDialog
        open={cancelling}
        title="Cancel the scheduled publication?"
        description="Nothing is published. You can schedule again later."
        confirmLabel="Cancel schedule"
        cancelLabel="Keep schedule"
        tone="danger"
        onConfirm={runCancel}
        onCancel={() => setCancelling(false)}
        onError={(error) => {
          setCancelling(false);
          setFailure(describeFailure(error, 'cancel'));
        }}
      />
    </div>
  );
}
