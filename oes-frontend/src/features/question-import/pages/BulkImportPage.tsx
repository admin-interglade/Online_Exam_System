import { useRef, useState } from 'react';
import { FileArchive, FileSpreadsheet } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { Checkbox } from '@/components/inputs/Checkbox';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import {
  useImportQuestions,
  useLastQuestionImport,
  usePreviewQuestionImport,
} from '@/hooks/use-question-import-queries';
import { type ImportResult } from '@/types/question-import';

import { QUESTION_IMPORT_CONTRACT, type QuestionImportContract } from '../access';
import { FilePicker } from '../components/FilePicker';
import { ImportGuide } from '../components/ImportGuide';
import { ImportResults } from '../components/ImportResults';
import { PendingReviewNotice } from '../components/PendingReviewNotice';
import { TemplateDownloads } from '../components/TemplateDownloads';
import {
  checkFile,
  describeFailure,
  formatBytes,
  type ImportFailure,
  listExtensions,
} from '../import-model';

import styles from '../QuestionImport.module.css';

const ZIP_EXTENSIONS = ['.zip'] as const;

function limitHint(extensions: readonly string[], maxBytes: number | null): string {
  return maxBytes === null
    ? `${listExtensions(extensions)} only. The maximum file size has not been confirmed yet, so the server may refuse a large file.`
    : `${listExtensions(extensions)} only, up to ${formatBytes(maxBytes)}.`;
}

/** Bulk import of questions, with the capabilities the agreed backend contract supports. */
export function BulkImportPage() {
  return <BulkImportScreen contract={QUESTION_IMPORT_CONTRACT} />;
}

/**
 * Download the template, choose the completed file (and an image ZIP), have the backend validate
 * it, then import. Choosing a file never imports it. Every count, duplicate and status shown is
 * the backend's; the browser only checks the file's name and size for quick feedback.
 */
export function BulkImportScreen({ contract }: { contract: QuestionImportContract }) {
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [zip, setZip] = useState<File | null>(null);
  const [zipError, setZipError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [preview, setPreview] = useState<{
    file: File;
    zip: File | null;
    result: ImportResult;
  } | null>(null);
  const [failure, setFailure] = useState<ImportFailure | null>(null);
  /** The file whose import has finished: it is never sent a second time. */
  const [importedFile, setImportedFile] = useState<File | null>(null);
  const [pendingChange, setPendingChange] = useState<{ next: File | null } | null>(null);
  const submitting = useRef(false);

  const previewRequest = usePreviewQuestionImport();
  const importRequest = useImportQuestions();
  const lastImport = useLastQuestionImport();

  const operational = contract.preview || contract.importQuestions;
  const busy = previewRequest.isPending || importRequest.isPending;
  // A preview counts only for exactly the files it was made from.
  const currentPreview =
    preview && preview.file === file && preview.zip === zip ? preview.result : null;
  const hasImportOptions = zip !== null || confirmed || currentPreview !== null;
  const uncertain = failure?.uncertain ?? false;

  const applyFile = (next: File | null) => {
    setFile(next);
    setFileError(null);
    setConfirmed(false);
    setPreview(null);
    setFailure(null);
  };

  const changeFile = (next: File | null) => {
    if (next) {
      const problem = checkFile(next, {
        extensions: contract.fileExtensions,
        maxBytes: contract.maxFileBytes,
      });
      if (problem) {
        setFileError(problem);
        return;
      }
    }
    if (file && hasImportOptions) setPendingChange({ next });
    else applyFile(next);
  };

  const changeZip = (next: File | null) => {
    if (next) {
      const problem = checkFile(next, {
        extensions: ZIP_EXTENSIONS,
        maxBytes: contract.maxImageZipBytes,
      });
      if (problem) {
        setZipError(problem);
        return;
      }
    }
    setZip(next);
    setZipError(null);
    setConfirmed(false);
    setPreview(null);
  };

  const validate = () => {
    if (!file || submitting.current) return;
    submitting.current = true;
    setFailure(null);
    const files = { file, imageZip: zip };
    previewRequest.mutate(files, {
      onSuccess: (result) => {
        setPreview({ file, zip, result });
      },
      onError: (error) => {
        setFailure(describeFailure(error, 'PREVIEW'));
      },
      onSettled: () => {
        submitting.current = false;
      },
    });
  };

  const importBlocker = !contract.importQuestions
    ? 'Importing questions is not available yet.'
    : !file
      ? 'Choose a question file first.'
      : uncertain
        ? 'The result of the last import is unknown, so this file cannot be sent again.'
        : importedFile === file
          ? 'This file has already been imported. To import rows that failed, correct them and choose the corrected file.'
          : contract.preview && !currentPreview
            ? 'Validate the file first.'
            : currentPreview?.outcome === 'FAILED'
              ? 'The file failed validation. Correct it and choose the corrected file.'
              : !confirmed
                ? 'Tick the confirmation to continue.'
                : null;

  const runImport = () => {
    if (!file || importBlocker !== null || submitting.current) return;
    submitting.current = true;
    setFailure(null);
    importRequest.mutate(
      { file, imageZip: zip },
      {
        onSuccess: () => {
          setImportedFile(file);
          setPreview(null);
          setConfirmed(false);
        },
        onError: (error) => {
          setFailure(describeFailure(error, 'IMPORT'));
        },
        onSettled: () => {
          submitting.current = false;
        },
      },
    );
  };

  const canConfirm =
    file !== null &&
    !uncertain &&
    importedFile !== file &&
    (!contract.preview || (currentPreview !== null && currentPreview.outcome !== 'FAILED'));

  return (
    <div className={styles.page}>
      <PageHeader
        title="Bulk import questions"
        description="Add many questions to the question bank from one Excel or CSV file."
      />

      {!operational && (
        <Alert status="warning" title="Bulk import is not available yet">
          The import service for questions has not been released, so files cannot be validated or
          imported from this page yet. The instructions below describe how it will work.
        </Alert>
      )}

      <div className={styles.sections}>
        <ImportGuide contract={contract} />
        <TemplateDownloads contract={contract} />

        <Card as="section" aria-label="Question file" title="2. Choose the completed file">
          <FilePicker
            name="question file"
            icon={FileSpreadsheet}
            hint={limitHint(contract.fileExtensions, contract.maxFileBytes)}
            accept={contract.fileExtensions.join(',')}
            file={file}
            error={fileError}
            disabled={!operational || busy}
            testId="question-import-file"
            onPick={changeFile}
            onRemove={() => {
              changeFile(null);
            }}
          />
        </Card>

        {contract.imageZip && (
          <Card
            as="section"
            aria-label="Question images"
            title="3. Add the images (optional)"
            description="Only needed when the file refers to images. Every image reference in the file must match an image in the ZIP."
          >
            <FilePicker
              name="image ZIP"
              icon={FileArchive}
              hint={limitHint(ZIP_EXTENSIONS, contract.maxImageZipBytes)}
              accept=".zip"
              file={zip}
              error={zipError}
              disabled={!operational || busy}
              testId="question-import-zip"
              onPick={changeZip}
              onRemove={() => {
                changeZip(null);
              }}
            />
          </Card>
        )}

        <Card
          as="section"
          aria-label="Validate and import"
          title={`${contract.imageZip ? '4' : '3'}. Validate and import`}
        >
          <div className={styles.stack}>
            {contract.importQuestions && (
              <Checkbox
                label="I have checked this file and understand that imported questions stay in Draft / Pending Review until they are approved."
                checked={confirmed}
                disabled={!canConfirm || busy}
                onChange={(event) => {
                  setConfirmed(event.target.checked);
                }}
              />
            )}
            <div className={styles.inline}>
              {(contract.preview || !contract.importQuestions) && (
                <Button
                  variant="secondary"
                  disabled={!contract.preview || !file || importRequest.isPending}
                  loading={previewRequest.isPending}
                  onClick={validate}
                >
                  Validate file
                </Button>
              )}
              <Button
                disabled={importBlocker !== null || previewRequest.isPending}
                loading={importRequest.isPending}
                onClick={runImport}
              >
                Import questions
              </Button>
            </div>
            {busy ? (
              <p className={styles.muted} role="status">
                {importRequest.isPending
                  ? 'Importing questions… Keep this page open and do not upload the file again.'
                  : 'Checking every row… This can take a moment for large files.'}
              </p>
            ) : (
              importBlocker && <p className={styles.muted}>{importBlocker}</p>
            )}
            {failure && (
              <Alert
                status={failure.uncertain ? 'warning' : 'error'}
                title={failure.title}
                action={
                  failure.uncertain ? (
                    <Button
                      variant="link"
                      onClick={() => {
                        applyFile(null);
                      }}
                    >
                      I have checked the question bank; start again
                    </Button>
                  ) : undefined
                }
              >
                {failure.message}
                {failure.fields.length > 0 && ` Reported for: ${failure.fields.join(', ')}.`}
              </Alert>
            )}
          </div>
        </Card>

        {currentPreview && file ? (
          <ImportResults
            key="preview"
            result={currentPreview}
            fileName={file.name}
            errorReport={contract.errorReport}
          />
        ) : (
          lastImport && (
            <>
              <PendingReviewNotice result={lastImport.result} />
              <ImportResults
                key={lastImport.result.importId ?? 'import'}
                result={lastImport.result}
                fileName={lastImport.fileName}
                errorReport={contract.errorReport}
              />
            </>
          )
        )}
      </div>

      <ConfirmDialog
        open={pendingChange !== null}
        title={pendingChange?.next ? 'Replace the question file?' : 'Remove the question file?'}
        description="The validation results and your confirmation for the current file will be cleared. The image ZIP, if you added one, is kept."
        confirmLabel={pendingChange?.next ? 'Replace file' : 'Remove file'}
        onConfirm={() => {
          if (pendingChange) applyFile(pendingChange.next);
          setPendingChange(null);
        }}
        onCancel={() => {
          setPendingChange(null);
        }}
      />
    </div>
  );
}
