import { type ReactNode } from 'react';

import { Button } from '@/components/buttons/Button';

import styles from './DataTable.module.css';

interface BulkActionBarProps {
  selectedCount: number;
  onClearSelection: () => void;
  children: ReactNode;
}

/** Shown above the table while rows are selected; hosts the caller's bulk actions. */
export function BulkActionBar({ selectedCount, onClearSelection, children }: BulkActionBarProps) {
  return (
    <div className={styles.bulkBar}>
      <p className={styles.bulkCount} aria-live="polite">
        {selectedCount} selected
      </p>
      <div className={styles.bulkActions}>{children}</div>
      <Button variant="tertiary" size="sm" onClick={onClearSelection}>
        Clear selection
      </Button>
    </div>
  );
}
