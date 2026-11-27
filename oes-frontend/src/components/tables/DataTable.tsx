import { type ReactNode } from 'react';

import { Pagination } from '@/components/common/Pagination';
import { type DropdownItem } from '@/components/dropdowns/types';
import { cn } from '@/utils/class-names';

import { BulkActionBar } from './BulkActionBar';
import { ColumnVisibilityMenu } from './ColumnVisibilityMenu';
import { DataTableBody } from './DataTableBody';
import { DataTableHeader } from './DataTableHeader';
import { TableStatus } from './TableStatus';
import {
  type ColumnVisibilityState,
  type DataTableColumn,
  type DataTablePagination,
  type DataTableSelection,
  type SortState,
  type TableDensity,
} from './types';
import { useColumnVisibility } from './use-column-visibility';

import styles from './DataTable.module.css';

export interface DataTableProps<TRow> {
  /** Describes the table; also labels the scroll region. */
  caption: string;
  hideCaption?: boolean;
  columns: ReadonlyArray<DataTableColumn<TRow>>;
  rows: readonly TRow[];
  getRowId: (row: TRow) => string;
  /** Human label for a row, used in checkbox/action aria-labels. Defaults to "row N". */
  getRowLabel?: (row: TRow, index: number) => string;
  sort?: SortState | null;
  onSortChange?: (sort: SortState | null) => void;
  pagination?: DataTablePagination;
  /** Slot for search/filters; the table does not own filter logic. */
  toolbar?: ReactNode;
  selection?: DataTableSelection;
  bulkActions?: (selectedIds: ReadonlySet<string>) => ReactNode;
  rowActions?: (row: TRow) => DropdownItem[];
  /** Controlled column visibility; local state is used when omitted. */
  columnVisibility?: ColumnVisibilityState;
  showColumnToggle?: boolean;
  density?: TableDensity;
  striped?: boolean;
  loading?: boolean;
  /** Truthy when loading failed. A string replaces the default friendly message. */
  error?: boolean | string;
  onRetry?: () => void;
  emptyState?: ReactNode;
  errorState?: ReactNode;
  className?: string;
}

const defaultRowLabel = (_row: unknown, index: number) => `row ${index + 1}`;

/**
 * Data table for server-driven lists. Sorting, paging, filtering and selection are controlled
 * by the parent (typically via React Query); the table renders state and reports intent.
 */
export function DataTable<TRow>({
  caption,
  hideCaption = false,
  columns,
  rows,
  getRowId,
  getRowLabel = defaultRowLabel,
  sort,
  onSortChange,
  pagination,
  toolbar,
  selection,
  bulkActions,
  rowActions,
  columnVisibility,
  showColumnToggle = true,
  density = 'comfortable',
  striped = false,
  loading = false,
  error = false,
  onRetry,
  emptyState,
  errorState,
  className,
}: DataTableProps<TRow>) {
  const visibility = useColumnVisibility(columns, columnVisibility);
  const visibleColumns = columns.filter((column) => !visibility.hiddenColumnIds.has(column.id));
  const pageIds = rows.map(getRowId);
  const selectedOnPage = selection
    ? pageIds.filter((id) => selection.selectedIds.has(id)).length
    : 0;

  const updateSelection = (ids: readonly string[], checked: boolean) => {
    if (!selection) return;
    const next = new Set(selection.selectedIds);
    ids.forEach((id) => (checked ? next.add(id) : next.delete(id)));
    selection.onSelectionChange(next);
  };

  let statusContent: ReactNode = null;
  if (error) {
    statusContent = errorState ?? (
      <TableStatus
        kind="error"
        message={typeof error === 'string' ? error : undefined}
        onRetry={onRetry}
      />
    );
  } else if (rows.length === 0) {
    statusContent = emptyState ?? <TableStatus kind="empty" />;
  }

  const hasSelectionBar = Boolean(selection && bulkActions && selection.selectedIds.size > 0);
  const showToolbar = Boolean(toolbar) || showColumnToggle;

  return (
    <div className={cn(styles.container, className)}>
      {showToolbar && (
        <div className={styles.toolbar}>
          <div className={styles.toolbarSlot}>{toolbar}</div>
          {showColumnToggle && <ColumnVisibilityMenu columns={columns} visibility={visibility} />}
        </div>
      )}
      {hasSelectionBar && selection && bulkActions && (
        <BulkActionBar
          selectedCount={selection.selectedIds.size}
          onClearSelection={() => {
            selection.onSelectionChange(new Set());
          }}
        >
          {bulkActions(selection.selectedIds)}
        </BulkActionBar>
      )}
      {/* Focusable so keyboard users can scroll wide tables horizontally. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region must be focusable (WCAG 2.1.1) */}
      <div className={styles.scroll} role="region" aria-label={caption} tabIndex={0}>
        <table
          className={cn(styles.table, styles[density], striped && styles.striped)}
          aria-busy={loading || undefined}
        >
          <caption className={hideCaption ? 'srOnly' : styles.caption}>{caption}</caption>
          <DataTableHeader
            columns={visibleColumns}
            sort={sort}
            onSortChange={onSortChange}
            hasRowActions={Boolean(rowActions)}
            selection={
              selection && {
                allSelected: rows.length > 0 && selectedOnPage === rows.length,
                someSelected: selectedOnPage > 0,
                disabled: loading || rows.length === 0,
                onToggleAll: (checked) => {
                  updateSelection(pageIds, checked);
                },
              }
            }
          />
          <DataTableBody
            columns={visibleColumns}
            rows={rows}
            getRowId={getRowId}
            getRowLabel={getRowLabel}
            selectedIds={selection?.selectedIds}
            onToggleRow={
              selection &&
              ((rowId, checked) => {
                updateSelection([rowId], checked);
              })
            }
            rowActions={rowActions}
            loading={loading}
            statusContent={statusContent}
          />
        </table>
      </div>
      {pagination && <Pagination {...pagination} disabled={loading} />}
    </div>
  );
}
