import { useState } from 'react';
import { FileDown } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { bulkUploadsService } from '@/services/school-bulk-uploads/bulk-uploads-service';
import {
  type BulkReportType,
  type DownloadFormat,
  type UploadDetail,
} from '@/types/school-bulk-uploads';

import { actionFailure, REPORT_DESCRIPTIONS, REPORT_LABELS, saveBlob } from '../labels';

import styles from '@/features/school-students/SchoolStudents.module.css';

const FORMATS: readonly DownloadFormat[] = ['xlsx', 'csv'];

/** The reports this upload offers, as Excel or CSV, downloaded with the session. */
export function ReportDownloads({ upload }: { upload: UploadDetail }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  if (upload.reports.length === 0) return null;

  const download = async (type: BulkReportType, format: DownloadFormat) => {
    const key = `${type}.${format}`;
    setBusy(key);
    setFailure(null);
    try {
      const blob = await bulkUploadsService.downloadReport(upload.id, type, format);
      saveBlob(blob, `${upload.reference}-${type}.${format}`);
    } catch (error: unknown) {
      setFailure(actionFailure(error));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card as="section" aria-label="Reports" title="Reports">
      <div className={styles.stack}>
        {upload.reports.map((type) => (
          <div key={type} className={styles.toolbarFooter}>
            <div className={styles.stack}>
              <strong>{REPORT_LABELS[type]}</strong>
              <span className={styles.muted}>{REPORT_DESCRIPTIONS[type]}</span>
            </div>
            <div className={styles.inline}>
              {FORMATS.map((format) => (
                <Button
                  key={format}
                  size="sm"
                  variant="secondary"
                  leadingIcon={<FileDown aria-hidden="true" />}
                  loading={busy === `${type}.${format}`}
                  disabled={busy !== null && busy !== `${type}.${format}`}
                  aria-label={`Download ${REPORT_LABELS[type]} as ${format.toUpperCase()}`}
                  onClick={() => void download(type, format)}
                >
                  {format.toUpperCase()}
                </Button>
              ))}
            </div>
          </div>
        ))}
        {failure && (
          <Alert status="error" title="The report was not downloaded">
            {failure}
          </Alert>
        )}
      </div>
    </Card>
  );
}
