import { Download } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';

import { useScorecardDownload } from '../use-scorecard-download';

import styles from '../StudentResult.module.css';

/**
 * "Download Scorecard": the official PDF of the published result. Hidden (not disabled) when the
 * organization does not offer downloads; busy, and deaf to repeated clicks, while it runs.
 */
export function ScorecardDownload({
  attemptId,
  available,
}: {
  attemptId: string;
  available: boolean;
}) {
  const { download, downloading, error, reference, clearError } = useScorecardDownload(attemptId);
  if (!available) return null;
  return (
    <>
      <Button
        variant="secondary"
        leadingIcon={<Download aria-hidden="true" />}
        loading={downloading}
        disabled={downloading}
        onClick={() => void download()}
      >
        Download Scorecard
      </Button>
      <span role="status" className={styles.muted}>
        {reference && !downloading && !error ? `Scorecard reference ${reference}` : ''}
      </span>
      {error ? (
        <Alert status="error" title="Download failed" onDismiss={clearError}>
          {error}
        </Alert>
      ) : null}
    </>
  );
}
