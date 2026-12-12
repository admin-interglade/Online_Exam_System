import { useState } from 'react';
import { FileDown } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { questionImportService } from '@/services/question-import/question-import-service';
import { type TemplateFormat } from '@/types/question-import';
import { saveBlob } from '@/utils/download';

import { type QuestionImportContract } from '../access';
import { downloadFailure } from '../import-model';

import styles from '../QuestionImport.module.css';

const FORMAT_LABELS: Readonly<Record<TemplateFormat, string>> = { xlsx: 'Excel', csv: 'CSV' };

/** Downloads the approved template. Off until the download mechanism is agreed. */
export function TemplateDownloads({ contract }: { contract: QuestionImportContract }) {
  const [busy, setBusy] = useState<TemplateFormat | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const download = async (format: TemplateFormat) => {
    setBusy(format);
    setFailure(null);
    try {
      saveBlob(
        await questionImportService.downloadTemplate(format),
        `question-import-template.${format}`,
      );
    } catch (error: unknown) {
      setFailure(downloadFailure(error));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card as="section" aria-label="Template" title="1. Download the template">
      <div className={styles.stack}>
        <div className={styles.inline}>
          {contract.templateFormats.map((format, index) => (
            <Button
              key={format}
              variant={index === 0 ? 'primary' : 'secondary'}
              leadingIcon={<FileDown aria-hidden="true" />}
              disabled={!contract.templateDownload || (busy !== null && busy !== format)}
              loading={busy === format}
              onClick={() => void download(format)}
            >
              Download {FORMAT_LABELS[format]} template
            </Button>
          ))}
        </div>
        {!contract.templateDownload && (
          <p className={styles.muted}>
            Not available yet: the approved template has not been published for download. Ask your
            administrator for the template file.
          </p>
        )}
        {failure && (
          <Alert status="error" title="The template was not downloaded">
            {failure} You can try again.
          </Alert>
        )}
      </div>
    </Card>
  );
}
