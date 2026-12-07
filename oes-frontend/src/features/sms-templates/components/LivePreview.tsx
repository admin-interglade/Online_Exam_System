import { Alert } from '@/components/alerts/Alert';
import { Card } from '@/components/common/Card';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useSmsPreview } from '@/hooks/use-messaging-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type SmsPreviewRequest } from '@/types/messaging';

import { describeLength, placeholderToken } from '../template-labels';
import { ValidationReport } from './ValidationReport';

import styles from '../SmsTemplates.module.css';

/**
 * The backend's verdict on some template content: the message rendered with sample data, its
 * length as an operator counts it, and the placeholder and DLT checks. Nothing here is computed
 * in the browser.
 */
export function LivePreview({
  request,
  subject,
  idleText = 'Choose an event type and enter the template text to see the check and a preview.',
}: {
  /** Null while there is nothing the backend could check. */
  request: SmsPreviewRequest | null;
  subject: string;
  idleText?: string;
}) {
  const preview = useSmsPreview(request);
  const data = request ? preview.data : undefined;

  return (
    <Card
      as="section"
      aria-label="Check and preview"
      title="Check and preview"
      description="Checked and rendered by the server with sample data. Nothing is sent."
    >
      <div className={styles.column} aria-live="polite" aria-busy={preview.isFetching}>
        {request === null ? (
          <p className={styles.muted}>{idleText}</p>
        ) : preview.isError ? (
          <Alert status="error" title="The check could not be run">
            {normalizeApiError(preview.error).kind === 'validation'
              ? 'The server did not accept this content. Check the fields and try again.'
              : normalizeApiError(preview.error).userMessage}
          </Alert>
        ) : !data ? (
          <Skeleton height="var(--size-control-lg)" />
        ) : (
          <>
            <div className={styles.fact}>
              <span className={styles.muted}>Message with sample data</span>
              <p className={styles.bubble} data-testid="sms-preview-text">
                {data.text}
              </p>
            </div>
            <p className={styles.name}>{describeLength(data)}</p>
            {data.segments > 1 && (
              <Alert status="info">
                This message is sent and billed as {String(data.segments)} SMS parts. Real values
                can make it longer or shorter than the sample.
              </Alert>
            )}
            {data.unresolvedPlaceholders.length > 0 && (
              <p className={styles.muted}>
                No sample value for {data.unresolvedPlaceholders.map(placeholderToken).join(', ')};
                shown in brackets above.
              </p>
            )}
            <ValidationReport validation={data.validation} subject={subject} />
          </>
        )}
      </div>
    </Card>
  );
}
