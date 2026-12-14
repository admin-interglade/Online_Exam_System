import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { type FilterOption, type PublicationReadiness } from '@/types/result-review';

import { formatWhen, plural, SCOPE_LABELS } from '../review-model';

import styles from '../ResultReview.module.css';

interface PublicationConfirmationDialogProps {
  readonly open: boolean;
  readonly readiness: PublicationReadiness | null;
  readonly categories: readonly FilterOption[] | null;
  /** The ISO instant of a scheduled publication; null to publish now. */
  readonly publishAt: string | null;
  readonly timeZone: string;
  readonly onConfirm: () => Promise<void>;
  readonly onCancel: () => void;
  readonly onError: (error: unknown) => void;
}

/** Last check before publishing or scheduling: the server's counts for the chosen scope. */
export function PublicationConfirmationDialog({
  open,
  readiness,
  categories,
  publishAt,
  timeZone,
  onConfirm,
  onCancel,
  onError,
}: PublicationConfirmationDialogProps) {
  const names = readiness?.categoryIds.map(
    (id) => categories?.find((category) => category.id === id)?.name ?? id,
  );
  const counts = readiness?.counts;
  return (
    <ConfirmDialog
      open={open}
      title={publishAt ? 'Schedule result publication?' : 'Publish results now?'}
      confirmLabel={publishAt ? 'Schedule publication' : 'Publish results'}
      onConfirm={onConfirm}
      onCancel={onCancel}
      onError={onError}
      description={
        <span className={styles.column}>
          <span>
            {readiness?.scope === 'CATEGORY'
              ? `Categories: ${names?.join(', ') ?? ''}.`
              : `${SCOPE_LABELS.ALL}.`}{' '}
            {publishAt
              ? `Results will be published on ${formatWhen(publishAt, timeZone)}, if the exam is still ready then.`
              : 'Results are published immediately.'}
          </span>
          {counts && (
            <span>
              {plural(counts.toPublish, 'result')} will be published
              {counts.withheld + counts.disqualified > 0
                ? `; ${plural(counts.withheld, 'withheld result')} and ${plural(counts.disqualified, 'disqualified result')} stay unpublished`
                : ''}
              .
            </span>
          )}
          <span>
            Students are notified, the leaderboard is updated and Level 2 eligibility is applied.
            Published results cannot be unpublished here.
          </span>
        </span>
      }
    />
  );
}
