import { type DragEvent, useId, useRef, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { cn } from '@/utils/class-names';

import styles from '@/features/school-students/SchoolStudents.module.css';

export interface FileDropZoneProps {
  disabled?: boolean;
  /** Short hint under the prompt, e.g. the limits. */
  hint: string;
  onFile: (file: File) => void;
}

/** Drag a file here or choose one. One file at a time; .xlsx and .csv. */
export function FileDropZone({ disabled = false, hint, onFile }: FileDropZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(false);
  const hintId = useId();

  const take = (files: FileList | null) => {
    const file = files?.[0];
    if (file && !disabled) onFile(file);
  };
  const over = (event: DragEvent) => {
    event.preventDefault();
    if (!disabled) setActive(true);
  };

  return (
    <div
      className={cn(styles.dropZone, active && styles.dropZoneActive)}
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
      <FileSpreadsheet className={styles.dropIcon} aria-hidden="true" />
      <p>Drag the completed file here, or</p>
      <Button
        variant="secondary"
        disabled={disabled}
        aria-describedby={hintId}
        onClick={() => inputRef.current?.click()}
      >
        Choose file
      </Button>
      <input
        ref={inputRef}
        type="file"
        hidden
        data-testid="bulk-upload-file"
        accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
        onChange={(event) => {
          take(event.target.files);
          event.target.value = '';
        }}
      />
      <p id={hintId} className={styles.muted}>
        {hint}
      </p>
    </div>
  );
}
