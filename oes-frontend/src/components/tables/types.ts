import { type ReactNode } from 'react';

import { type PaginationProps } from '@/components/common/Pagination';

export type SortDirection = 'asc' | 'desc';

export interface SortState {
  columnId: string;
  direction: SortDirection;
}

export type TableDensity = 'comfortable' | 'compact';

export interface DataTableColumn<TRow> {
  /** Stable id; also the key sent to the server for sorting. */
  id: string;
  /** Plain text header; also used in the column visibility menu. */
  header: string;
  cell: (row: TRow) => ReactNode;
  sortable?: boolean;
  /** Use 'end' for numeric columns so digits line up. */
  align?: 'start' | 'end';
  /** Any CSS width, e.g. a percentage or a token-based calc(). */
  width?: string;
  /** Whether users may hide this column. Defaults to true. */
  hideable?: boolean;
  defaultHidden?: boolean;
}

export interface DataTableSelection {
  selectedIds: ReadonlySet<string>;
  onSelectionChange: (selectedIds: ReadonlySet<string>) => void;
}

export type DataTablePagination = Omit<PaginationProps, 'className' | 'disabled'>;

export interface ColumnVisibilityState {
  hiddenColumnIds: ReadonlySet<string>;
  onHiddenColumnsChange: (hiddenColumnIds: ReadonlySet<string>) => void;
}
