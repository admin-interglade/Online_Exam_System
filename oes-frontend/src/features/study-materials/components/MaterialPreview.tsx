import { ExternalLink, RefreshCw } from 'lucide-react';

import { env } from '@/app/configuration/env';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { DocumentFrame } from '@/components/media/DocumentFrame';
import { SanitizedHtml } from '@/components/media/SanitizedHtml';
import { VideoPlayer } from '@/components/media/VideoPlayer';
import { useExpired } from '@/hooks/use-expired';
import { useMaterialPreview } from '@/hooks/use-study-material-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type StudyMaterial } from '@/types/study-materials';
import { safeHttpsUrl } from '@/utils/safe-url';
import { openableUrl } from '@/utils/signed-url';
import { toEmbedUrl } from '@/utils/video-embed';

import styles from '../StudyMaterials.module.css';

/** What a student would get for this material (no visibility check, no usage log). */
export function MaterialPreview({ material }: { material: StudyMaterial }) {
  const enabled = material.hasSource && material.allowedActions.includes('PREVIEW');
  const preview = useMaterialPreview(material.id, enabled);
  const expired = useExpired(preview.data?.expiresAt ?? null);

  if (!material.allowedActions.includes('PREVIEW')) return null;
  if (!material.hasSource) {
    return <p className={styles.muted}>Add content to the material to preview it.</p>;
  }
  if (preview.isPending) return <Skeleton height="var(--size-modal-sm)" />;
  if (preview.isError) {
    return (
      <ErrorState
        title="The preview could not be loaded"
        message={
          normalizeApiError(preview.error).kind === 'notFound'
            ? 'This material no longer exists.'
            : undefined
        }
        onRetry={() => void preview.refetch()}
        retrying={preview.isFetching}
      />
    );
  }

  const { accessUrl, content, externalUrl } = preview.data;
  const fileUrl = openableUrl(accessUrl, env.isDevelopment);
  const link = safeHttpsUrl(externalUrl);
  const embed = toEmbedUrl(externalUrl);

  return (
    <div className={styles.column}>
      {expired && (
        <Alert
          status="warning"
          title="The preview link has expired"
          action={
            <Button
              variant="link"
              leadingIcon={<RefreshCw aria-hidden="true" />}
              loading={preview.isFetching}
              onClick={() => void preview.refetch()}
            >
              Refresh the preview
            </Button>
          }
        >
          Preview links are short-lived. Refresh to open the file again.
        </Alert>
      )}
      {content !== null && <SanitizedHtml html={content} />}
      {fileUrl !== null &&
        (material.type === 'VIDEO' ? (
          <VideoPlayer kind="file" src={fileUrl} title={material.title} />
        ) : (
          <DocumentFrame src={fileUrl} title={`Preview of ${material.title}`} />
        ))}
      {embed !== null && <VideoPlayer kind="embed" src={embed} title={material.title} />}
      {link !== null && (
        <a href={link} target="_blank" rel="noopener noreferrer">
          Open the link in a new tab
          <ExternalLink aria-hidden="true" />
          <span className="srOnly"> (opens in a new tab)</span>
        </a>
      )}
      {content === null && fileUrl === null && link === null && (
        <p className={styles.muted}>There is nothing to show for this material yet.</p>
      )}
    </div>
  );
}
