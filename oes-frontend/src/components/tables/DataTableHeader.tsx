import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';

import { cn } from '@/utils/class-names';

import { TableCheckbox } from './TableCheckbox';
import { type DataTableColumn, type SortState } from './types';

import styles from './DataTable.module.css';

interface HeaderSelection {
  allSelected: boolean;
  someSelected: boolean;
  disabled: boolean;
  onToggleAll: (checked: boolean) => void;
}

interface DataTableHeaderProps<TRow> {
  columns: ReadonlyArray<DataTableColumn<TRow>>;
  sort: SortState | null | undefined;
  onSortChange: ((sort: SortState | null) => void) | undefined;
  selection: HeaderSelection | undefined;
  hasRowActions: boolean;
}

/** Sort cycle on repeated clicks: ascending → descending → unsorted. */
function nextSort(columnId: string, current: SortState | null | undefined): SortState | null {
  if (current?.columnId !== columnId) return { columnId, direction: 'asc' };
  return current.direction === 'asc' ? { columnId, direction: 'desc' } : null;
}

function SortIcon({ direction }: { direction: SortState['direction'] | undefined }) {
  if (direction === 'asc') return <ArrowUp aria-hidden="true" />;
  if (direction === 'desc') return <ArrowDown aria-hidden="true" />;
  return <ArrowUpDown aria-hidden="true" className={styles.sortIdle} />;
}

export function DataTableHeader<TRow>({
  columns,
  sort,
  onSortChange,
  selection,
  hasRowActions,
}: DataTableHeaderProps<TRow>) {
  return (
    <thead className={styles.head}>
      <tr>
        {selection && (
          <th scope="col" className={styles.selectCell}>
            <TableCheckbox
              aria-label="Select all rows on this page"
              checked={selection.allSelected}
              indeterminate={selection.someSelected && !selection.allSelected}
              disabled={selection.disabled}
              onChange={selection.onToggleAll}
            />
          </th>
        )}
        {columns.map((column) => {
          const direction = sort?.columnId === column.id ? sort.direction : undefined;
          const isSortable = Boolean(column.sortable && onSortChange);
          let ariaSort: 'ascending' | 'descending' | 'none' | undefined;
          if (isSortable) {
            if (direction === 'asc') ariaSort = 'ascending';
            else if (direction === 'desc') ariaSort = 'descending';
            else ariaSort = 'none';
          }
          return (
            <th
              key={column.id}
              scope="col"
              aria-sort={ariaSort}
              style={{ width: column.width }}
              className={cn(styles.headerCell, column.align === 'end' && styles.alignEnd)}
            >
              {isSortable ? (
                <button
                  type="button"
                  className={cn(styles.sortButton, direction && styles.sortActive)}
                  onClick={() => onSortChange?.(nextSort(column.id, sort))}
                >
                  {column.header}
                  <SortIcon direction={direction} />
                </button>
              ) : (
                column.header
              )}
            </th>
          );
        })}
        {hasRowActions && (
          <th scope="col" className={cn(styles.headerCell, styles.actionsCell)}>
            <span className="srOnly">Actions</span>
          </th>
        )}
      </tr>
    </thead>
  );
}
