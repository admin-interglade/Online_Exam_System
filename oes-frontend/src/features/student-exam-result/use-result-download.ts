import { useCallback, useRef, useState } from 'react';

import { normalizeApiError } from '@/services/api/api-error';
import { examEvaluationService } from '@/services/exam-evaluation/exam-evaluation-service';
import { saveBlob } from '@/utils/download';

import { downloadErrorText } from './result-model';

/**
 * Downloads the official result PDF. Repeated clicks while a download runs are ignored; the file
 * comes as a Blob from the authenticated API, so no storage URL ever reaches the browser.
 */
export function useResultDownload(attemptId: string) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const download = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setDownloading(true);
    setError(null);
    try {
      const file = await examEvaluationService.downloadResult(attemptId);
      saveBlob(file.blob, file.fileName);
    } catch (failure: unknown) {
      setError(downloadErrorText(normalizeApiError(failure)));
    } finally {
      busy.current = false;
      setDownloading(false);
    }
  }, [attemptId]);

  return { download, downloading, error, clearError: useCallback(() => setError(null), []) };
}
