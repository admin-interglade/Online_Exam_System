import { Link, NavLink, useNavigate } from 'react-router';
import { Menu } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { IconButton } from '@/components/buttons/IconButton';
import { DropdownMenu } from '@/components/dropdowns/DropdownMenu';
import { BrandMark } from '@/layouts/shared/BrandMark';
import { ThemeMenu } from '@/layouts/shared/ThemeMenu';
import { useAppSelector } from '@/store/hooks';
import { selectIsAuthenticated } from '@/store/slices/auth-slice';
import { cn } from '@/utils/class-names';

import { PUBLIC_HEADER_LINKS } from './public-navigation';

import styles from './PublicHeader.module.css';

/** Sticky, translucent public header: brand, page links, theme and account CTAs. */
export function PublicHeader() {
  const navigate = useNavigate();
  const isAuthenticated = useAppSelector(selectIsAuthenticated);

  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <BrandMark to={ROUTES.HOME} />
        <nav aria-label="Primary" className={styles.links}>
          {PUBLIC_HEADER_LINKS.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              className={({ isActive }) => cn(styles.link, isActive && styles.linkActive)}
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
        <div className={styles.actions}>
          <ThemeMenu />
          <span className={styles.mobileMenu}>
            <DropdownMenu
              label="Site navigation"
              align="end"
              items={PUBLIC_HEADER_LINKS.map((link) => ({
                id: link.to,
                label: link.label,
                onSelect: () => void navigate(link.to),
              }))}
              renderTrigger={(triggerProps) => (
                <IconButton
                  {...triggerProps}
                  aria-label="Open site navigation"
                  icon={<Menu aria-hidden="true" />}
                />
              )}
            />
          </span>
          {isAuthenticated ? (
            <Link to={ROUTES.DASHBOARD} className={cn(styles.cta, styles.ctaPrimary)}>
              Go to dashboard
            </Link>
          ) : (
            <>
              <Link to={ROUTES.LOGIN} className={cn(styles.cta, styles.ctaGhost)}>
                Log in
              </Link>
              <Link to={ROUTES.REGISTER} className={cn(styles.cta, styles.ctaPrimary)}>
                Register
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
