import { Link, NavLink, useNavigate } from 'react-router';
import { ArrowRight, Menu, Sigma } from 'lucide-react';

import { FREE_QUIZ_ENTRY, ROUTES } from '@/app/routes/paths';
import { IconButton } from '@/components/buttons/IconButton';
import { DropdownMenu } from '@/components/dropdowns/DropdownMenu';
import { BrandMark } from '@/layouts/shared/BrandMark';
import { ThemeMenu } from '@/layouts/shared/ThemeMenu';
import { useAppSelector } from '@/store/hooks';
import { selectIsAuthenticated } from '@/store/slices/auth-slice';
import { cn } from '@/utils/class-names';

import { PUBLIC_HEADER_LINKS } from './public-navigation';

import styles from './PublicHeader.module.css';

/** Sticky public header: brand, pill navigation, theme, Sign In and the free quiz CTA. */
export function PublicHeader() {
  const navigate = useNavigate();
  const isAuthenticated = useAppSelector(selectIsAuthenticated);

  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <BrandMark to={ROUTES.HOME} icon={Sigma} />
        <nav aria-label="Primary" className={styles.links}>
          {PUBLIC_HEADER_LINKS.map((link) =>
            link.highlight === false ? (
              <Link key={link.label} to={link.to} className={styles.link}>
                {link.label}
              </Link>
            ) : (
              <NavLink
                key={link.label}
                to={link.to}
                end={link.end}
                className={({ isActive }) => cn(styles.link, isActive && styles.linkActive)}
              >
                {link.label}
              </NavLink>
            ),
          )}
        </nav>
        <div className={styles.actions}>
          <ThemeMenu />
          <span className={styles.mobileMenu}>
            <DropdownMenu
              label="Site navigation"
              align="end"
              items={PUBLIC_HEADER_LINKS.map((link) => ({
                id: link.label,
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
                Sign In
              </Link>
              <Link to={FREE_QUIZ_ENTRY} className={cn(styles.cta, styles.ctaAmber)}>
                Play Quiz — Free <ArrowRight aria-hidden="true" />
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
