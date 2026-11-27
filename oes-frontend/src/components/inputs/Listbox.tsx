import { useEffect, useRef } from 'react';
import { Check } from 'lucide-react';

import { cn } from '@/utils/class-names';

import { type ListboxState } from './use-listbox';

import styles from './Listbox.module.css';

export interface ListboxProps {
  state: ListboxState;
  isSelected: (value: string) => boolean;
  multiple?: boolean;
  emptyText?: string;
  /** Accessible name for the listbox, usually the field label text. */
  'aria-label'?: string;
}

/** Popup option list rendered by Select and MultiSelect. Focus stays on the combobox input. */
export function Listbox({
  state,
  isSelected,
  multiple = false,
  emptyText = 'No options found',
  'aria-label': ariaLabel,
}: ListboxProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const { isOpen, filtered, activeIndex, listboxId, optionId, select, setActiveIndex } = state;

  useEffect(() => {
    if (!isOpen || activeIndex < 0) return;
    const element = listRef.current?.querySelector<HTMLElement>(
      `#${CSS.escape(optionId(activeIndex))}`,
    );
    // jsdom does not implement scrollIntoView, so guard the call.
    if (typeof element?.scrollIntoView === 'function') element.scrollIntoView({ block: 'nearest' });
  }, [isOpen, activeIndex, optionId]);

  if (!isOpen) return null;

  return (
    <ul
      ref={listRef}
      id={listboxId}
      role="listbox"
      aria-label={ariaLabel}
      aria-multiselectable={multiple || undefined}
      className={styles.listbox}
    >
      {filtered.length === 0 && (
        <li className={styles.empty} role="presentation">
          {emptyText}
        </li>
      )}
      {filtered.map((option, index) => {
        const selected = isSelected(option.value);
        return (
          // Keyboard interaction is handled by the combobox input via aria-activedescendant.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events
          <li
            key={option.value}
            id={optionId(index)}
            role="option"
            aria-selected={selected}
            aria-disabled={option.disabled || undefined}
            className={cn(
              styles.option,
              index === activeIndex && styles.active,
              selected && styles.selected,
              option.disabled && styles.disabled,
            )}
            // Prevent the input from blurring so focus never leaves the combobox.
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            onMouseMove={() => {
              if (!option.disabled && index !== activeIndex) setActiveIndex(index);
            }}
            onClick={() => {
              select(option);
            }}
          >
            <span className={styles.optionLabel}>{option.label}</span>
            {selected && <Check className={styles.check} aria-hidden="true" />}
            {multiple && !selected && <span className={styles.checkSpacer} aria-hidden="true" />}
          </li>
        );
      })}
    </ul>
  );
}
