import { useState } from 'react';

import { type ColumnVisibilityState, type DataTableColumn } from './types';

/**
 * Resolves column visibility: uses the parent's controlled state when given (e.g. to persist
 * preferences), otherwise keeps it locally, seeded from each column's `defaultHidden`.
 */
export function useColumnVisibility<TRow>(
  columns: ReadonlyArray<DataTableColumn<TRow>>,
  controlled: ColumnVisibilityState | undefined,
): ColumnVisibilityState {
  const [localHidden, setLocalHidden] = useState<ReadonlySet<string>>(
    () => new Set(columns.filter((column) => column.defaultHidden).map((column) => column.id)),
  );
  return (
    controlled ?? {
      hiddenColumnIds: localHidden,
      onHiddenColumnsChange: setLocalHidden,
    }
  );
}
