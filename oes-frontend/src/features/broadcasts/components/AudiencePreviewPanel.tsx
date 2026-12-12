import { Users } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { type AudiencePreview } from '@/types/broadcasts';

import { formatCount } from '../broadcast-labels';

import styles from '../Broadcasts.module.css';

export interface AudiencePreviewPanelProps {
  /** The latest preview, whatever audience it was made for. */
  preview: AudiencePreview | null;
  /** True when the form's audience or channels differ from what was previewed. */
  stale: boolean;
  loading: boolean;
  /** Why the preview failed, in the user's words. */
  error: string | null;
  onPreview: () => void;
}

/**
 * The audience as the backend counts it: how many students match and how many each channel can
 * reach. Only numbers are shown; the students themselves never reach the browser.
 */
export function AudiencePreviewPanel({
  preview,
  stale,
  loading,
  error,
  onPreview,
}: AudiencePreviewPanelProps) {
  const current = preview !== null && !stale;
  return (
    <Card
      as="section"
      aria-label="Audience preview"
      title="Audience preview"
      description="Preview the audience before sending. The server counts the students who match."
    >
      <div className={styles.column}>
        <Button
          variant="secondary"
          loading={loading}
          leadingIcon={<Users aria-hidden="true" />}
          onClick={onPreview}
        >
          {loading ? 'Counting…' : preview ? 'Preview audience again' : 'Preview audience'}
        </Button>
        {error !== null && (
          <Alert status="error" title="The audience could not be previewed">
            {error}
          </Alert>
        )}
        {preview !== null && stale && (
          <Alert status="warning" title="The audience or channels changed">
            Preview the audience again before sending. The numbers below are for the earlier
            selection.
          </Alert>
        )}
        {preview === null && error === null && (
          <p className={styles.muted} role="status">
            No preview yet. Sending is available after a preview.
          </p>
        )}
        {preview !== null && (
          <div className={styles.column} aria-live="polite">
            <p className={styles.stack}>
              <span className={styles.muted}>Students who will receive it</span>
              <span className={styles.previewTotal}>{formatCount(preview.totalEligible)}</span>
            </p>
            <ul className={styles.previewList} aria-label="Reach by channel">
              {preview.channels.map((item) => (
                <li key={item.channel} className={styles.stack}>
                  <span className={styles.previewRow}>
                    <span>{item.label}</span>
                    <strong>
                      {formatCount(item.eligible)} {item.eligible === 1 ? 'student' : 'students'}
                    </strong>
                  </span>
                  {item.issue !== null && <span className={styles.muted}>{item.issue}</span>}
                </li>
              ))}
            </ul>
            {current && preview.totalEligible === 0 && (
              <Alert status="warning" title="No students match">
                Change the target audience. A broadcast needs at least one recipient.
              </Alert>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
