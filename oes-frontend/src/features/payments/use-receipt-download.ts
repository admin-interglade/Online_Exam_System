import { useCallback, useRef, useState } from 'react';

import { normalizeApiError } from '@/services/api/api-error';
import { paymentHistoryService } from '@/services/payments/payment-history-service';
import { saveBlob } from '@/utils/download';

import { receiptErrorText } from './receipt-model';

/**
 * Downloads one receipt at a time. `downloadingId` drives the busy button; repeated clicks on
 * the same receipt while it downloads are ignored.
 */
export function useReceiptDownload() {
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const download = useCallback(
    async (item: { paymentId: string; receiptNumber: string | null }) => {
      if (busy.current) return;
      busy.current = true;
      setDownloadingId(item.paymentId);
      setError(null);
      try {
        const file = await paymentHistoryService.downloadReceipt(item);
        saveBlob(file.blob, file.fileName);
      } catch (failure: unknown) {
        setError(receiptErrorText(normalizeApiError(failure)));
      } finally {
        busy.current = false;
        setDownloadingId(null);
      }
    },
    [],
  );

  return { download, downloadingId, error, clearError: useCallback(() => setError(null), []) };
}
