import { NavLink } from 'react-router';

import { NAVIGATION_ITEMS } from '@/app/routes/feature-registry';
import { Tooltip } from '@/components/common/Tooltip';
import { useAccess } from '@/hooks/use-access';
import { cn } from '@/utils/class-names';

import styles from './SidebarNav.module.css';

export interface SidebarNavProps {
  /** Icon-only mode; labels move into tooltips and remain available to screen readers. */
  collapsed?: boolean;
  /** Called after a link is chosen (closes the mobile drawer). */
  onNavigate?: () => void;
}

/** Primary navigation built from the registry and filtered by the central access rules. */
export function SidebarNav({ collapsed = false, onNavigate }: SidebarNavProps) {
  const can = useAccess();
  const items = NAVIGATION_ITEMS.filter((item) => can(item.access));

  return (
    <nav aria-label="Primary" className={styles.nav}>
      <ul className={styles.list}>
        {items.map(({ id, label, to, icon: Icon }) => {
          const link = (
            <NavLink
              to={to}
              onClick={onNavigate}
              className={({ isActive }) => cn(styles.link, isActive && styles.active)}
            >
              <Icon className={styles.icon} aria-hidden="true" />
              <span className={cn(styles.label, collapsed && 'srOnly')}>{label}</span>
            </NavLink>
          );
          return (
            <li key={id}>
              {collapsed ? (
                <Tooltip content={label} placement="end">
                  {link}
                </Tooltip>
              ) : (
                link
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
