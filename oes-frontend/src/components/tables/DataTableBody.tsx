import { type ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';

import { IconButton } from '@/components/buttons/IconButton';
import { DropdownMenu } from '@/components/dropdowns/DropdownMenu';
import { type DropdownItem } from '@/components/dropdowns/types';
import { Skeleton } from '@/components/loaders/Skeleton';
import { TABLE_SKELETON_ROWS } from '@/constants/ui';
import { cn } from '@/utils/class-names';

import { TableCheckbox } from './TableCheckbox';
import { type DataTableColumn } from './types';

import styles from './DataTable.module.css';

interface DataTableBodyProps<TRow> {
  columns: ReadonlyArray<DataTableColumn<TRow>>;
  rows: readonly TRow[];
  getRowId: (row: TRow) => string;
  getRowLabel: (row: TRow, index: number) => string;
  selectedIds: ReadonlySet<string> | undefined;
  onToggleRow: ((rowId: string, checked: boolean) => void) | undefined;
  rowActions: ((row: TRow) => DropdownItem[]) | undefined;
  loading: boolean;
  /** Rendered in place of rows when set; already resolved by DataTable. */
  statusContent: ReactNode;
}

export function DataTableBody<TRow>({
  columns,
  rows,
  getRowId,
  getRowLabel,
  selectedIds,
  onToggleRow,
  rowActions,
  loading,
  statusContent,
}: DataTableBodyProps<TRow>) {
  const hasSelection = Boolean(selectedIds && onToggleRow);
  const columnCount = columns.length + (hasSelection ? 1 : 0) + (rowActions ? 1 : 0);

  if (loading) {
    return (
      <tbody>
        {Array.from({ length: TABLE_SKELETON_ROWS }, (_, rowIndex) => (
          <tr key={rowIndex} className={styles.row}>
            {Array.from({ length: columnCount }, (__, cellIndex) => (
              <td key={cellIndex} className={styles.cell}>
                <Skeleton variant="text" />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    );
  }

  if (statusContent) {
    return (
      <tbody>
        <tr>
          <td colSpan={columnCount} className={styles.statusCell}>
            {statusContent}
          </td>
        </tr>
      </tbody>
    );
  }

  return (
    <tbody>
      {rows.map((row, index) => {
        const rowId = getRowId(row);
        const rowLabel = getRowLabel(row, index);
        const isSelected = selectedIds?.has(rowId) ?? false;
        return (
          <tr key={rowId} className={cn(styles.row, isSelected && styles.selected)}>
            {hasSelection && (
              <td className={cn(styles.cell, styles.selectCell)}>
                <TableCheckbox
                  aria-label={`Select ${rowLabel}`}
                  checked={isSelected}
                  onChange={(checked) => onToggleRow?.(rowId, checked)}
                />
              </td>
            )}
            {columns.map((column) => (
              <td
                key={column.id}
                className={cn(styles.cell, column.align === 'end' && styles.alignEnd)}
              >
                {column.cell(row)}
              </td>
            ))}
            {rowActions && (
              <td className={cn(styles.cell, styles.actionsCell)}>
                <DropdownMenu
                  items={rowActions(row)}
                  align="end"
                  renderTrigger={(triggerProps) => (
                    <IconButton
                      {...triggerProps}
                      size="sm"
                      aria-label={`Actions for ${rowLabel}`}
                      icon={<MoreHorizontal aria-hidden="true" />}
                    />
                  )}
                />
              </td>
            )}
          </tr>
        );
      })}
    </tbody>
  );
}
