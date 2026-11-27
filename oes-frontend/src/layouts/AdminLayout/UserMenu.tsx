import { ChevronDown, LogOut } from 'lucide-react';

import { Avatar } from '@/components/common/Avatar';
import { DropdownMenu } from '@/components/dropdowns/DropdownMenu';
import { ROLE_LABELS } from '@/constants/roles';
import { useLogout } from '@/hooks/use-logout';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentUser } from '@/store/slices/auth-slice';

import styles from './UserMenu.module.css';

/** Current user's avatar with account actions. */
export function UserMenu() {
  const user = useAppSelector(selectCurrentUser);
  const { logout, isLoggingOut } = useLogout();
  if (!user) return null;

  const primaryRole = user.roles[0];
  return (
    <DropdownMenu
      align="end"
      label="Account"
      items={[
        {
          id: 'logout',
          label: 'Sign out',
          icon: <LogOut aria-hidden="true" />,
          disabled: isLoggingOut,
          onSelect: () => void logout(),
        },
      ]}
      renderTrigger={(triggerProps) => (
        <button
          {...triggerProps}
          type="button"
          className={styles.trigger}
          aria-label={`Account menu for ${user.displayName}`}
        >
          <Avatar name={user.displayName} size="sm" decorative />
          <span className={styles.identity}>
            <span className={styles.name}>{user.displayName}</span>
            {primaryRole && <span className={styles.role}>{ROLE_LABELS[primaryRole]}</span>}
          </span>
          <ChevronDown className={styles.chevron} aria-hidden="true" />
        </button>
      )}
    />
  );
}
