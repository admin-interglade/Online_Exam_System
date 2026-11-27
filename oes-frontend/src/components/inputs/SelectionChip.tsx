import { X } from 'lucide-react';

import styles from './Listbox.module.css';

export interface SelectionChipProps {
  label: string;
  onRemove: () => void;
  disabled?: boolean;
}

/** Removable chip for a MultiSelect value. Internal to inputs; use common/Tag elsewhere. */
export function SelectionChip({ label, onRemove, disabled = false }: SelectionChipProps) {
  return (
    <span className={styles.chip}>
      <span className={styles.chipLabel}>{label}</span>
      <button
        type="button"
        className={styles.chipRemove}
        aria-label={`Remove ${label}`}
        disabled={disabled}
        onClick={onRemove}
      >
        <X aria-hidden="true" />
      </button>
    </span>
  );
}
