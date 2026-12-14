import { ExternalLink, RefreshCw } from 'lucide-react';

import { env } from '@/app/configuration/env';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { DocumentFrame } from '@/components/media/DocumentFrame';
import { SanitizedHtml } from '@/components/media/SanitizedHtml';
import { VideoPlayer } from '@/components/media/VideoPlayer';
import { useExpired } from '@/hooks/use-expired';
import { type StudentMaterial } from '@/types/study-materials';
import { safeHttpsUrl } from '@/utils/safe-url';
import { openableUrl } from '@/utils/signed-url';
import { toEmbedUrl } from '@/utils/video-embed';

import styles from '../StudentStudyMaterials.module.css';

/**
 * Shows the material the way its type needs: article HTML (sanitized), a document or image in an
 * inline frame, a hosted video player, or a provider's embedded player with an open-in-a-new-tab
 * link. Signed file URLs are short-lived: when one expires the viewer says so and reads the
 * material again on request instead of showing a dead frame.
 */
export function MaterialViewer({
  material,
  refreshing,
  onRefresh,
}: {
  material: StudentMaterial;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const expired = useExpired(material.expiresAt);
  const fileUrl = openableUrl(material.accessUrl, env.isDevelopment);
  const link = safeHttpsUrl(material.externalUrl);
  const embed = toEmbedUrl(material.externalUrl);
  const hasContent = material.content !== null && material.content.trim() !== '';

  if (!hasContent && fileUrl === null && link === null) {
    return (
      <Alert
        status="warning"
        title="This material cannot be shown right now"
        action={
          <Button variant="link" loading={refreshing} onClick={onRefresh}>
            Try again
          </Button>
        }
      >
        Its content is not available. Try again in a moment.
      </Alert>
    );
  }

  return (
    <div className={styles.viewer}>
      {fileUrl !== null && expired && (
        <Alert
          status="warning"
          title="This view has expired"
          action={
            <Button
              variant="link"
              leadingIcon={<RefreshCw aria-hidden="true" />}
              loading={refreshing}
              onClick={onRefresh}
            >
              Reload the material
            </Button>
          }
        >
          Links to files are short-lived for your security. Reload to keep reading.
        </Alert>
      )}
      {hasContent && <SanitizedHtml html={material.content ?? ''} />}
      {fileUrl !== null && !expired && (
        <>
          {material.type === 'VIDEO' ? (
            <VideoPlayer
              kind="file"
              src={fileUrl}
              title={material.title}
              allowDownload={material.downloadAllowed}
            />
          ) : (
            <DocumentFrame src={fileUrl} title={material.title} />
          )}
          {material.type !== 'VIDEO' && (
            <a href={fileUrl} target="_blank" rel="noopener noreferrer">
              Open in a new tab
              <ExternalLink aria-hidden="true" />
              <span className="srOnly"> (opens in a new tab)</span>
            </a>
          )}
        </>
      )}
      {embed !== null && <VideoPlayer kind="embed" src={embed} title={material.title} />}
      {link !== null && (
        <a href={link} target="_blank" rel="noopener noreferrer">
          {embed !== null ? 'Open the video in a new tab' : 'Open the link in a new tab'}
          <ExternalLink aria-hidden="true" />
          <span className="srOnly"> (opens in a new tab)</span>
        </a>
      )}
    </div>
  );
}
