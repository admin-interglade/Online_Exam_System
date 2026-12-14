import { useCallback, useState } from 'react';

import { useSignedDownload } from '@/hooks/use-certificates';
import { certificateService } from '@/services/certificates/certificate-service';
import { type ScorecardDownload } from '@/types/certificates';

import { scorecardErrorText } from './result-model';

/**
 * Downloads the official scorecard: the server generates it (once per result version), checks
 * ownership and publication, and answers with a short-lived signed link that the browser then
 * opens. Every click asks for a fresh link; repeated clicks while one runs are ignored.
 */
export function useScorecardDownload(attemptId: string) {
  const [reference, setReference] = useState<string | null>(null);
  const requestLink = useCallback(async () => {
    const scorecard: ScorecardDownload = await certificateService.scorecard(attemptId);
    setReference(scorecard.scorecardId);
    return scorecard;
  }, [attemptId]);
  const { download, pendingKey, error, clearError } = useSignedDownload(requestLink);
  return {
    download: useCallback(() => download('scorecard'), [download]),
    downloading: pendingKey !== null,
    error: error ? scorecardErrorText(error) : null,
    reference,
    clearError,
  };
}
