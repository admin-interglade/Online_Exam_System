import { useId, useRef } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { type MaterialLimits, type MaterialType } from '@/types/study-materials';
import { formatBytes } from '@/utils/format-bytes';

import { allowedExtensions } from '../form-model';

import styles from '../StudyMaterials.module.css';

/** Choose, replace or remove the file of a PDF, worksheet or video material. */
export function FileField({
  type,
  file,
  current,
  error,
  limits,
  disabled,
  onPick,
  onRemove,
}: {
  type: MaterialType;
  /** The file chosen in this form; uploaded when the material is saved. */
  file: File | null;
  /** The file already stored on the material. */
  current: { name: string; size: number | null } | null;
  error: string | undefined;
  limits: MaterialLimits;
  disabled: boolean;
  onPick: (file: File) => void;
  onRemove: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const extensions = allowedExtensions(type);
  const max = type === 'VIDEO' ? limits.maxVideoBytes : limits.maxFileBytes;
  const shown = file ? { name: file.name, size: file.size } : current;

  return (
    <div className={styles.column}>
      <div className={styles.fileBox}>
        {shown ? (
          <span className={styles.stack}>
            <span className={styles.fileName}>{shown.name}</span>
            <span className={styles.muted}>
              {shown.size !== null ? formatBytes(shown.size) : ''}
              {file ? ' · will be uploaded when you save' : ' · current file'}
            </span>
          </span>
        ) : (
          <span className={styles.muted}>No file chosen yet.</span>
        )}
        <span className={styles.inline}>
          <Button
            variant="secondary"
            disabled={disabled}
            aria-describedby={hintId}
            onClick={() => input.current?.click()}
          >
            {current || file ? 'Replace file' : 'Choose file'}
          </Button>
          {file && (
            <Button variant="tertiary" disabled={disabled} onClick={onRemove}>
              Remove chosen file
            </Button>
          )}
        </span>
        <input
          ref={input}
          type="file"
          hidden
          data-testid="material-file"
          accept={extensions.join(',')}
          onChange={(event) => {
            const next = event.target.files?.[0];
            if (next) onPick(next);
            event.target.value = '';
          }}
        />
      </div>
      <p id={hintId} className={styles.muted}>
        Accepted: {extensions.join(', ')}. Up to {formatBytes(max)}. The file is checked again by
        the server.
      </p>
      {error && (
        <Alert status="error" title="This file cannot be used">
          {error}
        </Alert>
      )}
    </div>
  );
}
