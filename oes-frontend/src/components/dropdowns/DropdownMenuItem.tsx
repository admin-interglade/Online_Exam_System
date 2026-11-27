import { type Ref } from 'react';
import { Check } from 'lucide-react';

import { cn } from '@/utils/class-names';

import { type DropdownItem } from './types';

import styles from './DropdownMenu.module.css';

interface DropdownMenuItemProps {
  item: DropdownItem;
  ref: Ref<HTMLButtonElement>;
  /** Called after a regular action runs, so the menu can close and restore focus. */
  onActivate: () => void;
}

/** One row of a DropdownMenu. Checkbox items keep the menu open so several can be toggled. */
export function DropdownMenuItem({ item, ref, onActivate }: DropdownMenuItemProps) {
  if (item.type === 'separator') {
    return <div role="separator" className={styles.separator} />;
  }

  if (item.type === 'checkbox') {
    return (
      <button
        ref={ref}
        type="button"
        role="menuitemcheckbox"
        aria-checked={item.checked}
        aria-disabled={item.disabled || undefined}
        tabIndex={-1}
        className={styles.item}
        onClick={() => {
          if (!item.disabled) item.onCheckedChange(!item.checked);
        }}
      >
        <span className={styles.check} aria-hidden="true">
          {item.checked && <Check />}
        </span>
        <span className={styles.itemLabel}>{item.label}</span>
      </button>
    );
  }

  return (
    <button
      ref={ref}
      type="button"
      role="menuitem"
      aria-disabled={item.disabled || undefined}
      tabIndex={-1}
      className={cn(styles.item, item.tone === 'danger' && styles.danger)}
      onClick={() => {
        if (item.disabled) return;
        item.onSelect();
        onActivate();
      }}
    >
      {item.icon && (
        <span className={styles.icon} aria-hidden="true">
          {item.icon}
        </span>
      )}
      <span className={styles.itemLabel}>{item.label}</span>
    </button>
  );
}
