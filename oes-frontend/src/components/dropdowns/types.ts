import { type KeyboardEvent, type ReactNode, type RefObject } from 'react';

interface BaseItem {
  id: string;
  disabled?: boolean;
}

export interface DropdownActionItem extends BaseItem {
  type?: 'item';
  label: string;
  icon?: ReactNode;
  /** Danger tone for destructive actions. Still confirm them with a ConfirmDialog. */
  tone?: 'default' | 'danger';
  onSelect: () => void;
}

export interface DropdownCheckboxItem extends BaseItem {
  type: 'checkbox';
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

export interface DropdownSeparator {
  type: 'separator';
  id: string;
}

export type DropdownItem = DropdownActionItem | DropdownCheckboxItem | DropdownSeparator;

/** Props the trigger element must spread to be wired to the menu. */
export interface DropdownTriggerProps {
  ref: RefObject<HTMLButtonElement | null>;
  id: string;
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  'aria-controls': string | undefined;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}
