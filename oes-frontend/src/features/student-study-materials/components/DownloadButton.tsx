import { Download } from 'lucide-react';

import { env } from '@/app/configuration/env';
import { Button } from '@/components/buttons/Button';
import { useNotify } from '@/hooks/use-notify';
import { useDownloadStudentMaterial } from '@/hooks/use-study-material-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { openInNewTab } from '@/utils/download';
import { openableUrl } from '@/utils/signed-url';

/**
 * Shown only when the material allows downloads. Each click asks the backend for a fresh
 * short-lived URL (it re-checks permission and logs the download) and opens it.
 */
export function DownloadButton({
  materialId,
  allowed,
  onRefused,
}: {
  materialId: string;
  allowed: boolean;
  /** The backend refused: the material changed since the page was read. */
  onRefused: () => void;
}) {
  const notify = useNotify();
  const download = useDownloadStudentMaterial();
  if (!allowed) return null;

  const start = async () => {
    try {
      const result = await download.mutateAsync(materialId);
      const url = openableUrl(result.downloadUrl, env.isDevelopment);
      if (url === null) {
        notify.error('The download link was not valid. Try again.');
        return;
      }
      openInNewTab(url);
    } catch (error: unknown) {
      const apiError = normalizeApiError(error);
      if (apiError.code === 'STUDY_MATERIAL_DOWNLOAD_NOT_ALLOWED') {
        notify.error('Downloading this material is not allowed. You can still read it here.');
        onRefused();
      } else if (apiError.kind === 'notFound') {
        notify.error('This material is no longer available.');
        onRefused();
      } else {
        notify.error('The download could not be started. Try again.');
      }
    }
  };

  return (
    <Button
      leadingIcon={<Download aria-hidden="true" />}
      loading={download.isPending}
      onClick={() => void start()}
    >
      Download
    </Button>
  );
}
