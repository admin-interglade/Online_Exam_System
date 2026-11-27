import { useCallback } from 'react';

import styles from './DataTable.module.css';

interface TableCheckboxProps {
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  'aria-label': string;
  onChange: (checked: boolean) => void;
}

/** Native checkbox for row selection; `indeterminate` can only be set through the DOM. */
export function TableCheckbox({
  checked,
  indeterminate = false,
  disabled = false,
  'aria-label': ariaLabel,
  onChange,
}: TableCheckboxProps) {
  const ref = useCallback(
    (element: HTMLInputElement | null) => {
      if (element) element.indeterminate = indeterminate;
    },
    [indeterminate],
  );
  return (
    <input
      ref={ref}
      type="checkbox"
      className={styles.checkbox}
      checked={checked}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(event) => {
        onChange(event.target.checked);
      }}
    />
  );
}
