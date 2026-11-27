import { type ReactNode, useId } from 'react';

import { useControllableState } from '@/hooks/use-controllable-state';
import { useRovingNavigation } from '@/hooks/use-roving-navigation';
import { cn } from '@/utils/class-names';

import styles from './Tabs.module.css';

export interface TabItem {
  value: string;
  label: ReactNode;
  content: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface TabsProps {
  items: TabItem[];
  /** Accessible name of the tab list. */
  'aria-label': string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  className?: string;
}

/**
 * WAI-ARIA tabs with automatic activation (arrow keys, Home, End). For route-based
 * sub-navigation use TabLinks instead, so each section has its own URL.
 */
export function Tabs({
  items,
  'aria-label': ariaLabel,
  value,
  defaultValue,
  onChange,
  className,
}: TabsProps) {
  const baseId = useId();
  const firstEnabled = items.find((item) => !item.disabled)?.value ?? '';
  const [selected, setSelected] = useControllableState(
    value,
    defaultValue ?? firstEnabled,
    onChange,
  );
  const onKeyDown = useRovingNavigation({
    orientation: 'horizontal',
    onNavigate: (element) => {
      const next = element.dataset.value;
      if (next !== undefined) setSelected(next);
    },
  });

  const tabId = (itemValue: string) => `${baseId}-tab-${itemValue}`;
  const panelId = (itemValue: string) => `${baseId}-panel-${itemValue}`;

  return (
    <div className={cn(styles.tabs, className)}>
      {/* Focus lives on the roving tab buttons, not the tablist container. */}
      {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus */}
      <div role="tablist" aria-label={ariaLabel} className={styles.list} onKeyDown={onKeyDown}>
        {items.map((item) => {
          const isSelected = item.value === selected;
          return (
            <button
              key={item.value}
              type="button"
              role="tab"
              id={tabId(item.value)}
              aria-selected={isSelected}
              aria-controls={panelId(item.value)}
              tabIndex={isSelected ? 0 : -1}
              disabled={item.disabled}
              className={styles.tab}
              data-roving-item=""
              data-value={item.value}
              onClick={() => {
                setSelected(item.value);
              }}
            >
              {item.icon && (
                <span className={styles.icon} aria-hidden="true">
                  {item.icon}
                </span>
              )}
              {item.label}
            </button>
          );
        })}
      </div>
      {items.map((item) => (
        <div
          key={item.value}
          role="tabpanel"
          id={panelId(item.value)}
          aria-labelledby={tabId(item.value)}
          hidden={item.value !== selected}
          tabIndex={0}
          className={styles.panel}
        >
          {item.value === selected && item.content}
        </div>
      ))}
    </div>
  );
}
