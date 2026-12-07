import { Card } from '@/components/common/Card';

import { type QuestionImportContract } from '../access';
import { listExtensions, TEMPLATE_COLUMNS } from '../import-model';

import styles from '../QuestionImport.module.css';

/** How to fill in the template, and what happens to imported questions. */
export function ImportGuide({ contract }: { contract: QuestionImportContract }) {
  return (
    <Card as="section" aria-label="Instructions" title="Before you start">
      <div className={styles.stack}>
        <ul className={styles.guide}>
          <li>
            Use the approved template ({listExtensions(contract.fileExtensions)}). Keep its column
            headings exactly as they are and enter one question per row. The template’s instructions
            say which columns are required and show example rows; delete the example rows before
            uploading.
          </li>
          <li>
            <strong>Answer types:</strong>{' '}
            {contract.answerTypes
              ? `use one of ${contract.answerTypes.join(', ')}.`
              : 'use only the answer types listed in the template’s instructions.'}{' '}
            <strong>Complexity:</strong>{' '}
            {contract.complexityLevels
              ? `use one of ${contract.complexityLevels.join(', ')}.`
              : 'use only the levels listed in the template’s instructions.'}
          </li>
          <li>
            <strong>Images:</strong> the value in <code>image_reference</code> must match the image
            exactly as the template’s instructions describe.{' '}
            {contract.imageZip
              ? 'Put the images in one ZIP file and add it in step 3.'
              : 'Uploading images with the file is not available yet.'}
          </li>
          <li>
            <strong>Review:</strong> imported questions are not live. They stay in Draft / Pending
            Review and cannot be used in exam papers until they pass review and approval.
          </li>
          <li>
            Duplicates are detected by the server. A question that already exists is never
            overwritten or removed.
          </li>
        </ul>
        <span className={styles.muted}>Template columns:</span>
        <dl className={styles.columns} aria-label="Template columns">
          {TEMPLATE_COLUMNS.map((column) => (
            <div key={column.name}>
              <dt>
                <code>{column.name}</code>
              </dt>
              <dd>{column.description}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Card>
  );
}
