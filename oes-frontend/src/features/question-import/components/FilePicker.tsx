import { type DragEvent, useId, useRef, useState } from 'react';
import { type LucideIcon } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { cn } from '@/utils/class-names';

import { formatBytes } from '../import-model';

import styles from '../QuestionImport.module.css';

export interface FilePickerProps {
  /** What is being chosen, e.g. "question file". Used in button names. */
  name: string;
  icon: LucideIcon;
  /** Formats and limits, shown under the prompt. */
  hint: string;
  /** Value for the input's `accept`; a convenience only, every file is checked again. */
  accept: string;
  file: File | null;
  /** Why the last chosen file was refused. */
  error: string | null;
  disabled?: boolean;
  testId: string;
  onPick: (file: File) => void;
  onRemove: () => void;
}

/**
 * One file, by drag-and-drop or the browse button. Once a file is chosen it shows its name and
 * size with Replace and Remove. Every control is a button, so it works from the keyboard.
 */
export function FilePicker({
  name,
  icon: Icon,
  hint,
  accept,
  file,
  error,
  disabled = false,
  testId,
  onPick,
  onRemove,
}: FilePickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(false);
  const hintId = useId();

  const take = (files: FileList | null) => {
    const next = files?.[0];
    if (next && !disabled) onPick(next);
  };
  const over = (event: DragEvent) => {
    event.preventDefault();
    if (!disabled) setActive(true);
  };
  const browse = () => inputRef.current?.click();

  return (
    <div className={styles.stack}>
      <div
        className={cn(!file && styles.dropZone, !file && active && styles.dropZoneActive)}
        onDragEnter={over}
        onDragOver={over}
        onDragLeave={() => {
          setActive(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setActive(false);
          take(event.dataTransfer.files);
        }}
      >
        {file ? (
          <div className={styles.selected}>
            <div className={styles.stack}>
              <span className={styles.fileName}>{file.name}</span>
              <span className={styles.muted}>{formatBytes(file.size)}</span>
            </div>
            <div className={styles.inline}>
              <Button
                size="sm"
                variant="secondary"
                disabled={disabled}
                aria-label={`Replace ${name}`}
                onClick={browse}
              >
                Replace
              </Button>
              <Button
                size="sm"
                variant="tertiary"
                disabled={disabled}
                aria-label={`Remove ${name}`}
                onClick={onRemove}
              >
                Remove
              </Button>
            </div>
          </div>
        ) : (
          <>
            <Icon className={styles.dropIcon} aria-hidden="true" />
            <p>Drag the {name} here, or</p>
            <Button
              variant="secondary"
              disabled={disabled}
              aria-describedby={hintId}
              onClick={browse}
            >
              Choose {name}
            </Button>
          </>
        )}
        <input
          ref={inputRef}
          type="file"
          hidden
          data-testid={testId}
          accept={accept}
          onChange={(event) => {
            take(event.target.files);
            event.target.value = '';
          }}
        />
      </div>
      <p id={hintId} className={styles.muted}>
        {hint}
      </p>
      {error && (
        <Alert status="error" title="The file was not selected">
          {error}
        </Alert>
      )}
    </div>
  );
}
