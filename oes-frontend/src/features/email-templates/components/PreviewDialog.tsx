import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Tabs } from '@/components/common/Tabs';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { Modal } from '@/components/modals/Modal';
import { useEmailPreview } from '@/hooks/use-email-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type EmailPreview, type PreviewRequest } from '@/types/email';

import { placeholderToken } from '../template-labels';
import { ValidationReport } from './ValidationReport';

import styles from '../EmailTemplates.module.css';

export interface PreviewDialogProps {
  /** What to render; null keeps the dialog closed. */
  request: PreviewRequest | null;
  /** Shown in the title, e.g. the template name. */
  name: string;
  onClose: () => void;
}

function failure(error: unknown): string {
  const apiError = normalizeApiError(error);
  if (apiError.kind === 'validation') {
    return 'The backend could not render this content. Check the subject and both bodies, then preview again.';
  }
  if (apiError.kind === 'notFound') return 'This template or version no longer exists.';
  if (apiError.kind === 'forbidden') return 'You do not have permission to preview templates.';
  return apiError.userMessage;
}

/**
 * The subject, HTML and plain text exactly as the backend's template engine renders them with
 * sample data. Closing returns to wherever it was opened from; nothing is saved or sent.
 */
export function PreviewDialog({ request, name, onClose }: PreviewDialogProps) {
  const preview = useEmailPreview(request);
  const unsaved = request?.kind === 'content';

  return (
    <Modal
      open={request !== null}
      onClose={onClose}
      size="lg"
      title={`Preview: ${name}`}
      description={
        unsaved
          ? 'Rendered by the server from the content in the editor. Nothing is saved or sent.'
          : 'Rendered by the server with sample data. Nothing is sent.'
      }
      footer={
        <Button variant="secondary" onClick={onClose}>
          {unsaved ? 'Back to editing' : 'Close'}
        </Button>
      }
    >
      {preview.isError ? (
        <ErrorState
          title="The preview could not be rendered"
          message={failure(preview.error)}
          onRetry={() => void preview.refetch()}
          retrying={preview.isFetching}
        />
      ) : preview.data === undefined ? (
        <div className={styles.column} aria-busy="true" aria-label="Rendering the preview">
          <Skeleton height="var(--size-control-lg)" />
          <Skeleton height="var(--size-modal-sm)" />
        </div>
      ) : (
        <Rendered preview={preview.data} unsaved={unsaved} />
      )}
    </Modal>
  );
}

function Rendered({ preview, unsaved }: { preview: EmailPreview; unsaved: boolean }) {
  const samples = Object.entries(preview.sampleData);
  return (
    <div className={styles.column}>
      {preview.unresolvedPlaceholders.length > 0 && (
        <Alert status="warning" title="No sample value for some placeholders">
          {preview.unresolvedPlaceholders.map(placeholderToken).join(', ')}{' '}
          {preview.unresolvedPlaceholders.length === 1 ? 'has' : 'have'} no sample value, so the
          preview shows the name in square brackets instead, for example [
          {preview.unresolvedPlaceholders[0]}]. Real emails use real values.
        </Alert>
      )}
      <ValidationReport
        validation={preview.validation}
        subject={unsaved ? 'The content in the editor' : 'This version'}
      />
      <dl className={styles.facts}>
        <div className={styles.fact}>
          <dt>Subject</dt>
          <dd>{preview.subject}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Version</dt>
          <dd>
            {preview.version === null ? 'Not saved yet' : `Version ${String(preview.version)}`}
          </dd>
        </div>
      </dl>
      <Tabs
        aria-label="Rendered email"
        items={[
          {
            value: 'html',
            label: 'HTML',
            content: (
              // No scripts, forms or navigation: the rendered email is display-only.
              <iframe
                title="HTML preview"
                sandbox=""
                srcDoc={preview.html}
                className={styles.frame}
              />
            ),
          },
          {
            value: 'text',
            label: 'Plain text',
            content: (
              <pre className={styles.source} aria-label="Plain-text preview">
                {preview.text}
              </pre>
            ),
          },
          {
            value: 'data',
            label: 'Sample data',
            content:
              samples.length === 0 ? (
                <p className={styles.muted}>This event type has no sample values.</p>
              ) : (
                <dl className={styles.facts}>
                  {samples.map(([key, value]) => (
                    <div key={key} className={styles.fact}>
                      <dt>
                        <code className={styles.token}>{placeholderToken(key)}</code>
                      </dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              ),
          },
        ]}
      />
    </div>
  );
}
