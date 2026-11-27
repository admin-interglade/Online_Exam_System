import { type ReactNode } from 'react';
import { NavLink } from 'react-router';

import { cn } from '@/utils/class-names';

import styles from './Tabs.module.css';

export interface TabLinkItem {
  to: string;
  label: ReactNode;
  icon?: ReactNode;
  /** Match only the exact path, not nested routes. */
  end?: boolean;
}

export interface TabLinksProps {
  items: TabLinkItem[];
  /** Accessible name of the navigation landmark, e.g. "User sections". */
  'aria-label': string;
  className?: string;
}

/**
 * Tab-styled sub-navigation between routes. Uses links (not role="tab") because each
 * section is a separate URL; NavLink sets aria-current="page" on the active one.
 */
export function TabLinks({ items, 'aria-label': ariaLabel, className }: TabLinksProps) {
  return (
    <nav aria-label={ariaLabel} className={cn(styles.tabs, className)}>
      <ul className={styles.list}>
        {items.map((item) => (
          <li key={item.to} className={styles.linkItem}>
            <NavLink
              to={item.to}
              end={item.end}
              className={({ isActive }) => cn(styles.tab, isActive && styles.active)}
            >
              {item.icon && (
                <span className={styles.icon} aria-hidden="true">
                  {item.icon}
                </span>
              )}
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
