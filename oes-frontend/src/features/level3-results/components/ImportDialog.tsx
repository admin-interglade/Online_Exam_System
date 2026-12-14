import { useRef, useState } from 'react';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Checkbox } from '@/components/inputs/Checkbox';
import { Modal } from '@/components/modals/Modal';
import { useConfirmImport, useResultConfig, useUploadImport } from '@/hooks/use-level3-results';
import { level3ResultsService } from '@/services/level3-results/level3-results-service';
import { type ImportConfirmResult, type ResultImport } from '@/types/level3-results';

import {
  describeResultsFailure,
  IMPORT_STATUS_TEXT,
  type ResultsFailure,
  saveBlob,
  validateImportFile,
} from '../level3-results-model';
import { Feedback } from './Feedback';

import styles from '../Level3Results.module.css';

/**
 * Bulk result upload: download the template, upload the filled file, review the row errors, then
 * confirm. Nothing is saved until the confirmation; the server validates the file again then.
 */
export function ImportDialog({ examId, onClose }: { examId: string; onClose: () => void }) {
  const config = useResultConfig(examId);
  const upload = useUploadImport(examId);
  const confirm = useConfirmImport(examId);
  const input = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | undefined>();
  const [checked, setChecked] = useState<ResultImport | null>(null);
  const [done, setDone] = useState<ImportConfirmResult | null>(null);
  const [allowPartial, setAllowPartial] = useState(false);
  const [failure, setFailure] = useState<ResultsFailure | null>(null);
  const [busy, setBusy] = useState(false);

  const partialAllowed = config.data?.allowPartialImport ?? false;

  const download = async (task: () => Promise<Blob>, fileName: string) => {
    setFailure(null);
    setBusy(true);
    try {
      saveBlob(await task(), fileName);
    } catch (error) {
      setFailure(describeResultsFailure(error, 'download'));
    } finally {
      setBusy(false);
    }
  };

  const runUpload = async () => {
    if (!file) {
      setFileError('Choose the filled Excel file.');
      return;
    }
    const problem = validateImportFile(file);
    setFileError(problem);
    if (problem) return;
    setFailure(null);
    setDone(null);
    try {
      setChecked(await upload.mutateAsync(file));
    } catch (error) {
      setChecked(null);
      setFailure(describeResultsFailure(error, 'import'));
    }
  };

  const runConfirm = async () => {
    if (!checked) return;
    setFailure(null);
    try {
      setDone(await confirm.mutateAsync({ importId: checked.importId, allowPartial }));
    } catch (error) {
      setFailure(describeResultsFailure(error, 'import'));
    }
  };

  const canConfirm =
    checked !== null &&
    done === null &&
    checked.status === 'VALIDATION_COMPLETED' &&
    checked.validRows > 0 &&
    (checked.invalidRows === 0 || (partialAllowed && allowPartial));

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      preventClose={upload.isPending || confirm.isPending}
      title="Bulk result upload"
      description="Download the template, fill in the scores, upload it, review the errors, then import."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {done ? 'Close' : 'Cancel'}
          </Button>
          <Button
            loading={confirm.isPending}
            disabled={!canConfirm}
            onClick={() => void runConfirm()}
          >
            Import results
          </Button>
        </>
      }
    >
      <div className={styles.column}>
        <Feedback
          failure={failure}
          notice={
            done
              ? `${String(done.processed)} results imported as drafts${done.failed > 0 ? `, ${String(done.failed)} failed` : ''}.`
              : null
          }
          noticeTitle="Import finished"
        />
        <div className={styles.actions}>
          <Button
            variant="secondary"
            leadingIcon={<Download aria-hidden="true" />}
            loading={busy}
            onClick={() => {
              void download(
                () => level3ResultsService.downloadTemplate(examId),
                'level-3-results-template.xlsx',
              );
            }}
          >
            Download template
          </Button>
        </div>
        <div className={styles.column}>
          <label htmlFor="level3-import-file">Filled template (.xlsx, up to 5 MB)</label>
          <input
            id="level3-import-file"
            ref={input}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setFileError(undefined);
              setChecked(null);
              setDone(null);
            }}
          />
          {fileError && (
            <p role="alert" className={styles.muted}>
              {fileError}
            </p>
          )}
          <div className={styles.actions}>
            <Button
              leadingIcon={<Upload aria-hidden="true" />}
              loading={upload.isPending}
              onClick={() => void runUpload()}
            >
              Upload and check
            </Button>
          </div>
        </div>
        {checked && (
          <div className={styles.column}>
            <div className={styles.grid}>
              <span>
                <FileSpreadsheet aria-hidden="true" /> {String(checked.totalRows)} rows
              </span>
              <Badge tone="success">{String(checked.validRows)} valid</Badge>
              <Badge tone={checked.invalidRows > 0 ? 'danger' : 'neutral'}>
                {String(checked.invalidRows)} with errors
              </Badge>
              <span>{IMPORT_STATUS_TEXT[checked.status]}</span>
            </div>
            {checked.errors.length > 0 && (
              <>
                <div className={styles.errors}>
                  <table>
                    <caption>Rows with errors</caption>
                    <thead>
                      <tr>
                        <th scope="col">Row</th>
                        <th scope="col">Field</th>
                        <th scope="col">Value</th>
                        <th scope="col">Problem</th>
                      </tr>
                    </thead>
                    <tbody>
                      {checked.errors.map((error) => (
                        <tr key={`${String(error.row)}-${error.field}-${error.message}`}>
                          <td>{error.row}</td>
                          <td>{error.field}</td>
                          <td>{error.value ?? '—'}</td>
                          <td>{error.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className={styles.actions}>
                  <Button
                    variant="secondary"
                    size="sm"
                    leadingIcon={<Download aria-hidden="true" />}
                    loading={busy}
                    onClick={() => {
                      void download(
                        () => level3ResultsService.downloadImportErrors(checked.importId),
                        'level-3-import-errors.xlsx',
                      );
                    }}
                  >
                    Download error report
                  </Button>
                </div>
                {checked.invalidRows > 0 &&
                  (partialAllowed ? (
                    <Checkbox
                      label="Import only the valid rows"
                      description="The rows with errors are skipped."
                      checked={allowPartial}
                      onChange={(event) => {
                        setAllowPartial(event.target.checked);
                      }}
                    />
                  ) : (
                    <Alert status="warning" title="Fix the file first">
                      Partial imports are off for this exam. Correct the rows above and upload the
                      file again.
                    </Alert>
                  ))}
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
