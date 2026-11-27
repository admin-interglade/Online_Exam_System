import { Columns3 } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { DropdownMenu } from '@/components/dropdowns/DropdownMenu';
import { type DropdownItem } from '@/components/dropdowns/types';

import { type ColumnVisibilityState, type DataTableColumn } from './types';

interface ColumnVisibilityMenuProps<TRow> {
  columns: ReadonlyArray<DataTableColumn<TRow>>;
  visibility: ColumnVisibilityState;
}

/** "Columns" menu with one checkbox per hideable column. At least one column stays visible. */
export function ColumnVisibilityMenu<TRow>({
  columns,
  visibility,
}: ColumnVisibilityMenuProps<TRow>) {
  const { hiddenColumnIds, onHiddenColumnsChange } = visibility;
  const visibleCount = columns.filter((column) => !hiddenColumnIds.has(column.id)).length;

  const items: DropdownItem[] = columns
    .filter((column) => column.hideable !== false)
    .map((column) => {
      const checked = !hiddenColumnIds.has(column.id);
      return {
        type: 'checkbox',
        id: column.id,
        label: column.header,
        checked,
        disabled: checked && visibleCount <= 1,
        onCheckedChange: (nextChecked: boolean) => {
          const next = new Set(hiddenColumnIds);
          if (nextChecked) next.delete(column.id);
          else next.add(column.id);
          onHiddenColumnsChange(next);
        },
      };
    });

  if (items.length === 0) return null;

  return (
    <DropdownMenu
      items={items}
      align="end"
      label="Visible columns"
      renderTrigger={(triggerProps) => (
        <Button
          {...triggerProps}
          variant="secondary"
          size="sm"
          leadingIcon={<Columns3 aria-hidden="true" />}
        >
          Columns
        </Button>
      )}
    />
  );
}
