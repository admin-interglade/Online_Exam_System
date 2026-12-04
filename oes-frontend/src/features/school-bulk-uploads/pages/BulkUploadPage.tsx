import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { FileDown, History } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { Tag } from '@/components/common/Tag';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useBulkUploadOptions, useUpload, useUploadFile } from '@/hooks/use-bulk-upload-queries';
import { bulkUploadsService } from '@/services/school-bulk-uploads/bulk-uploads-service';
import { type DownloadFormat } from '@/types/school-bulk-uploads';

import { FileDropZone } from '../components/FileDropZone';
import { actionFailure, checkFile, formatBytes, saveBlob, uploadFailure } from '../labels';
import { BULK_UPLOAD_PATHS } from '../paths';

import styles from '@/features/school-students/SchoolStudents.module.css';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Bulk registration, step 1: download the template, then upload the completed file. The backend
 * validates every row and nothing is registered until the preview is confirmed (next screen).
 * With `?retryOf=<upload id>` the file corrects that upload's failed rows.
 */
export function BulkUploadPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const retryParam = searchParams.get('retryOf');
  const retryOf = retryParam && UUID.test(retryParam) ? retryParam : null;
  const options = useBulkUploadOptions();
  const parent = useUpload(retryOf);
  const upload = useUploadFile();
  const [problem, setProblem] = useState<{ message: string; columns: string[] } | null>(null);
  const [templateBusy, setTemplateBusy] = useState<DownloadFormat | null>(null);
  const [templateError, setTemplateError] = useState<string | null>(null);

  const send = (file: File) => {
    const local = checkFile(file, options.data);
    if (local) {
      setProblem({ message: local, columns: [] });
      return;
    }
    setProblem(null);
    upload.mutate(
      { file, parentUploadId: retryOf },
      {
        onSuccess: (created) => {
          void navigate(BULK_UPLOAD_PATHS.detail(created.id));
        },
        onError: (error) => {
          setProblem(uploadFailure(error));
        },
      },
    );
  };

  const downloadTemplate = async (format: DownloadFormat) => {
    setTemplateBusy(format);
    setTemplateError(null);
    try {
      saveBlob(
        await bulkUploadsService.downloadTemplate(format),
        `student-registration-template.${format}`,
      );
    } catch (error: unknown) {
      setTemplateError(actionFailure(error));
    } finally {
      setTemplateBusy(null);
    }
  };

  const header = (
    <PageHeader
      title={retryOf ? 'Upload corrected rows' : 'Bulk student registration'}
      description="Register many students at once from an Excel or CSV file."
      actions={
        <Button
          variant="secondary"
          leadingIcon={<History aria-hidden="true" />}
          onClick={() => void navigate(BULK_UPLOAD_PATHS.history)}
        >
          Upload history
        </Button>
      }
    />
  );

  if (options.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        {header}
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (options.isError) {
    return (
      <div className={styles.page}>
        {header}
        <ErrorState
          title="Bulk registration could not be loaded"
          message={
            options.error.kind === 'forbidden'
              ? 'Your account is not linked to an active school, so you cannot register students.'
              : undefined
          }
          onRetry={options.error.kind === 'forbidden' ? undefined : () => void options.refetch()}
          retrying={options.isFetching}
        />
      </div>
    );
  }

  const settings = options.data;
  const failedInParent = parent.data ? parent.data.failedCount + parent.data.skippedCount : null;

  return (
    <div className={styles.page}>
      {header}

      {retryOf && (
        <Alert status="info" title="Retrying failed rows">
          {parent.data ? (
            <>
              This file corrects{' '}
              <Link to={BULK_UPLOAD_PATHS.detail(parent.data.id)}>{parent.data.reference}</Link>
              {failedInParent !== null
                ? `, which has ${String(failedInParent)} failed or skipped ${failedInParent === 1 ? 'row' : 'rows'}`
                : ''}
              . Download its “Failed rows to fix” file, correct the rows and upload it here.
              Students already registered are never registered twice.
            </>
          ) : parent.isError ? (
            'The upload being retried could not be loaded. You can still upload the corrected file.'
          ) : (
            'Loading the upload being retried…'
          )}
        </Alert>
      )}

      <div className={styles.sections}>
        <Card
          as="section"
          aria-label="Template"
          title="1. Download the template"
          description="It has instructions, a sample row, and dropdowns for grade and gender."
        >
          <div className={styles.stack}>
            <div className={styles.inline}>
              <Button
                leadingIcon={<FileDown aria-hidden="true" />}
                loading={templateBusy === 'xlsx'}
                onClick={() => void downloadTemplate('xlsx')}
              >
                Excel template
              </Button>
              <Button
                variant="secondary"
                leadingIcon={<FileDown aria-hidden="true" />}
                loading={templateBusy === 'csv'}
                onClick={() => void downloadTemplate('csv')}
              >
                CSV template
              </Button>
            </div>
            {templateError && (
              <Alert status="error" title="The template was not downloaded">
                {templateError}
              </Alert>
            )}
            <span className={styles.muted}>Columns (required ones marked *):</span>
            <ul className={styles.columns} aria-label="Template columns">
              {settings.columns.map((column) => (
                <li key={column.field} title={column.description}>
                  <Tag label={`${column.header}${column.required ? ' *' : ''}`} />
                </li>
              ))}
            </ul>
            <span className={styles.muted}>
              Delete the sample row before uploading. Rows whose email or mobile number already
              belongs to an account are skipped, never registered twice.
            </span>
          </div>
        </Card>

        <Card as="section" aria-label="Upload" title="2. Upload the completed file">
          <div className={styles.stack}>
            <FileDropZone
              disabled={upload.isPending}
              hint={`.xlsx or .csv, up to ${formatBytes(settings.maxFileBytes)} and ${settings.maxRows.toLocaleString('en-IN')} students.`}
              onFile={send}
            />
            {upload.isPending && (
              <p className={styles.muted} role="status">
                Checking every row… This can take a moment for large files.
              </p>
            )}
            {problem && (
              <Alert status="error" title="The file was not accepted">
                {problem.message}
                {problem.columns.length > 0 &&
                  ` Missing or repeated: ${problem.columns.join(', ')}.`}
              </Alert>
            )}
            <span className={styles.muted}>
              Nothing is registered yet: you see a preview of every row first, and confirm within{' '}
              {settings.confirmWithinHours} hours.
            </span>
          </div>
        </Card>
      </div>
    </div>
  );
}
