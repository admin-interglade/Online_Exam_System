import { Download } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';

import { useResultDownload } from '../use-result-download';

/**
 * "Download result": the official PDF of the same published result. Hidden (not disabled) when
 * the organization does not offer downloads; busy, and deaf to repeated clicks, while it runs.
 */
export function ResultDownload({ attemptId, available }: { attemptId: string; available: boolean }) {
  const { download, downloading, error, clearError } = useResultDownload(attemptId);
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
        Download result
      </Button>
      {error ? (
        <Alert status="error" title="Download failed" onDismiss={clearError}>
          {error}
        </Alert>
      ) : null}
    </>
  );
}
