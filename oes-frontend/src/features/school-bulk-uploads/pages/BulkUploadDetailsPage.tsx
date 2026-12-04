import { type ReactNode, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { CheckCircle2, RotateCcw, XCircle } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { StatCard } from '@/components/common/StatCard';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Checkbox } from '@/components/inputs/Checkbox';
import { Skeleton } from '@/components/loaders/Skeleton';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import {
  isRunning,
  useCancelUpload,
  useConfirmUpload,
  useUpload,
} from '@/hooks/use-bulk-upload-queries';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';
import { type UploadDetail } from '@/types/school-bulk-uploads';

import { ReportDownloads } from '../components/ReportDownloads';
import { UploadRowsTable } from '../components/UploadRowsTable';
import { UploadStatusBadge } from '../components/UploadStatusBadge';
import { actionFailure, formatBytes, formatDateTime } from '../labels';
import { BULK_UPLOAD_PATHS } from '../paths';

import styles from '@/features/school-students/SchoolStudents.module.css';

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString('en-IN')} ${count === 1 ? one : many}`;

/**
 * One upload: the validation preview and confirmation while it waits, live progress while the
 * students are registered in the background, then the final counts, reports and the retry of
 * failed rows. Progress is polled only while the upload is queued or processing.
 */
export function BulkUploadDetailsPage() {
  const { uploadId = '' } = useParams();
  const upload = useUpload(uploadId);

  if (upload.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (upload.isError) {
    const kind = normalizeApiError(upload.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title="Upload" />
        <ErrorState
          title={kind === 'notFound' ? 'Upload not found' : 'The upload could not be loaded'}
          message={kind === 'notFound' ? 'It does not belong to your school.' : undefined}
          onRetry={kind === 'notFound' ? undefined : () => void upload.refetch()}
          retrying={upload.isFetching}
        />
        <Link to={BULK_UPLOAD_PATHS.history}>Back to upload history</Link>
      </div>
    );
  }
  return <UploadView upload={upload.data} />;
}

function UploadView({ upload }: { upload: UploadDetail }) {
  const navigate = useNavigate();
  const running = isRunning(upload);
  const can = (action: UploadDetail['allowedActions'][number]) =>
    upload.allowedActions.includes(action);

  return (
    <div className={styles.page}>
      <PageHeader
        title={
          <span className={styles.inline}>
            {upload.reference} <UploadStatusBadge status={upload.status} />
          </span>
        }
        description={`${upload.fileName} · ${upload.fileFormat} · ${formatBytes(upload.fileSizeBytes)} · uploaded ${formatDateTime(upload.uploadedAt)}${upload.uploadedBy.name ? ` by ${upload.uploadedBy.name}` : ''}`}
        breadcrumbs={<Link to={BULK_UPLOAD_PATHS.history}>Back to upload history</Link>}
        actions={
          can('RETRY_FAILED') ? (
            <Button
              leadingIcon={<RotateCcw aria-hidden="true" />}
              onClick={() => void navigate(BULK_UPLOAD_PATHS.retry(upload.id))}
            >
              Retry failed rows
            </Button>
          ) : undefined
        }
      />

      <Notices upload={upload} />

      {upload.status === 'READY' ? (
        <PreviewSection upload={upload} />
      ) : (
        <OutcomeSection upload={upload} running={running} />
      )}

      <ReportDownloads upload={upload} />
      <UploadRowsTable upload={upload} running={running} />
    </div>
  );
}

function Notices({ upload }: { upload: UploadDetail }) {
  return (
    <>
      {upload.parent && (
        <Alert status="info" title="Corrected rows">
          This upload corrects the failed rows of{' '}
          <Link to={BULK_UPLOAD_PATHS.detail(upload.parent.id)}>{upload.parent.reference}</Link>
          {upload.parentFailedRows !== null
            ? `, which had ${plural(upload.parentFailedRows, 'failed row', 'failed rows')}`
            : ''}
          .
        </Alert>
      )}
      {upload.sameFileAs && upload.status === 'READY' && (
        <Alert status="warning" title="This file was uploaded before">
          The same file was uploaded as{' '}
          <Link to={BULK_UPLOAD_PATHS.detail(upload.sameFileAs.id)}>
            {upload.sameFileAs.reference}
          </Link>{' '}
          on {formatDateTime(upload.sameFileAs.createdAt)}. Students registered then are skipped as
          duplicates.
        </Alert>
      )}
      {upload.ignoredColumns.length > 0 && (
        <Alert status="info" title="Some columns were ignored">
          These columns are not part of the template and were not read:{' '}
          {upload.ignoredColumns.join(', ')}.
        </Alert>
      )}
      {upload.errorMessage && (
        <Alert status="error" title="Processing stopped">
          {upload.errorMessage}
        </Alert>
      )}
      {upload.retries.length > 0 && (
        <Alert status="info" title="Retried">
          Failed rows were uploaded again as{' '}
          {upload.retries.map((retry, index) => (
            <span key={retry.id}>
              {index > 0 ? ', ' : ''}
              <Link to={BULK_UPLOAD_PATHS.detail(retry.id)}>{retry.reference}</Link>
            </span>
          ))}
          .
        </Alert>
      )}
    </>
  );
}

function Stats({ children }: { children: ReactNode }) {
  return <div className={styles.stats}>{children}</div>;
}

function PreviewSection({ upload }: { upload: UploadDetail }) {
  const confirm = useConfirmUpload();
  const cancel = useCancelUpload();
  const notify = useNotify();
  const [reviewed, setReviewed] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const skipped = upload.invalidRows + upload.duplicateRows;

  const submit = () => {
    setFailure(null);
    confirm.mutate(upload.id, {
      onSuccess: () => {
        notify.success(`${upload.reference} confirmed. Students are being registered.`);
      },
      onError: (error) => {
        setFailure(actionFailure(error));
      },
    });
  };

  return (
    <>
      <Stats>
        <StatCard label="Rows in the file" value={upload.totalRows.toLocaleString('en-IN')} />
        <StatCard
          label="Ready to register"
          tone="success"
          value={upload.validRows.toLocaleString('en-IN')}
          hint={
            upload.reviewRows > 0
              ? `${plural(upload.reviewRows, 'needs', 'need')} a category review`
              : undefined
          }
        />
        <StatCard
          label="With errors"
          tone="error"
          value={upload.invalidRows.toLocaleString('en-IN')}
        />
        <StatCard
          label="Duplicates"
          tone="warning"
          value={upload.duplicateRows.toLocaleString('en-IN')}
        />
      </Stats>
      <Card as="section" aria-label="Confirm registration" title="Confirm registration">
        <div className={styles.stack}>
          {upload.validRows > 0 ? (
            <p>
              {plural(upload.validRows, 'student is', 'students are')} registered when you confirm.
              {skipped > 0
                ? ` ${plural(skipped, 'row', 'rows')} with errors or duplicates ${skipped === 1 ? 'is' : 'are'} skipped; download the error report to fix ${skipped === 1 ? 'it' : 'them'}.`
                : ''}{' '}
              Each student gets an activation link by email and SMS.
            </p>
          ) : (
            <Alert status="warning" title="No row can be registered">
              Fix the rows listed below and upload the file again.
            </Alert>
          )}
          {upload.confirmBefore && (
            <span className={styles.muted}>
              Confirm before {formatDateTime(upload.confirmBefore)}, or the upload expires.
            </span>
          )}
          {upload.validRows > 0 && (
            <Checkbox
              label="I have checked the preview and want to register these students."
              checked={reviewed}
              onChange={(event) => {
                setReviewed(event.target.checked);
              }}
            />
          )}
          {failure && (
            <Alert status="error" title="Not confirmed">
              {failure}
            </Alert>
          )}
          <div className={styles.actions}>
            {upload.allowedActions.includes('CANCEL') && (
              <Button
                variant="tertiary"
                leadingIcon={<XCircle aria-hidden="true" />}
                onClick={() => {
                  setCancelOpen(true);
                }}
              >
                Cancel upload
              </Button>
            )}
            {upload.allowedActions.includes('CONFIRM') && upload.validRows > 0 && (
              <Button
                leadingIcon={<CheckCircle2 aria-hidden="true" />}
                disabled={!reviewed}
                loading={confirm.isPending}
                onClick={submit}
              >
                {`Register ${plural(upload.validRows, 'student', 'students')}`}
              </Button>
            )}
          </div>
        </div>
      </Card>
      <ConfirmDialog
        open={cancelOpen}
        title={`Cancel ${upload.reference}?`}
        description="No student from this file is registered. You can upload the file again later."
        confirmLabel="Cancel upload"
        cancelLabel="Keep it"
        tone="danger"
        onCancel={() => {
          setCancelOpen(false);
        }}
        onConfirm={async () => {
          await cancel.mutateAsync(upload.id);
          setCancelOpen(false);
          notify.success(`${upload.reference} was cancelled.`);
        }}
        onError={(error) => {
          setFailure(actionFailure(error));
        }}
      />
    </>
  );
}

function OutcomeSection({ upload, running }: { upload: UploadDetail; running: boolean }) {
  const confirmed = upload.confirmedAt !== null;
  const processed = upload.createdCount + upload.failedCount + upload.skippedCount;
  const total = Math.max(upload.totalRows, 1);

  if (!confirmed) {
    return (
      <Alert status="info" title={upload.status === 'EXPIRED' ? 'Expired' : 'Cancelled'}>
        {upload.status === 'EXPIRED'
          ? 'This upload was not confirmed in time, so no student was registered. Upload the file again.'
          : 'This upload was cancelled, so no student was registered.'}
      </Alert>
    );
  }

  return (
    <>
      {running && (
        <Card as="section" aria-label="Progress" title="Registering students">
          <div className={styles.stack} role="status" aria-live="polite">
            <progress
              className={styles.progress}
              max={total}
              value={processed}
              aria-label="Rows processed"
            />
            <span>
              {processed.toLocaleString('en-IN')} of {upload.totalRows.toLocaleString('en-IN')} rows
              processed. This page updates by itself; you can leave it and come back.
            </span>
          </div>
        </Card>
      )}
      {!running && upload.status !== 'FAILED' && (
        <Alert
          status={upload.status === 'COMPLETED' ? 'success' : 'warning'}
          title={
            upload.status === 'COMPLETED' ? 'All students registered' : 'Done, with some problems'
          }
        >
          {plural(upload.createdCount, 'student was', 'students were')} registered
          {upload.skippedCount + upload.failedCount > 0
            ? `; ${plural(upload.skippedCount + upload.failedCount, 'row was', 'rows were')} not. Download “Failed rows to fix”, correct them and use “Retry failed rows”.`
            : '.'}
        </Alert>
      )}
      <Stats>
        <StatCard
          label="Registered"
          tone="success"
          value={upload.createdCount.toLocaleString('en-IN')}
        />
        <StatCard
          label="Skipped (duplicates)"
          tone="warning"
          value={upload.skippedCount.toLocaleString('en-IN')}
        />
        <StatCard label="Failed" tone="error" value={upload.failedCount.toLocaleString('en-IN')} />
        <StatCard label="Still to process" value={upload.pendingCount.toLocaleString('en-IN')} />
      </Stats>
      <Card as="section" aria-label="Activation messages" title="Activation messages">
        <dl className={styles.facts}>
          <div className={styles.fact}>
            <dt>Sent</dt>
            <dd>{upload.notifications.sent.toLocaleString('en-IN')}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Failed</dt>
            <dd>{upload.notifications.failed.toLocaleString('en-IN')}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Waiting</dt>
            <dd>{upload.notifications.pending.toLocaleString('en-IN')}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Finished</dt>
            <dd>{formatDateTime(upload.completedAt)}</dd>
          </div>
        </dl>
        {upload.notifications.failed > 0 && (
          <p className={styles.muted}>
            Students whose message failed are registered; resend their link from their student page.
          </p>
        )}
      </Card>
    </>
  );
}
