import { Link, Outlet } from 'react-router';

import { env } from '@/app/configuration/env';
import { ROUTES } from '@/app/routes/paths';
import { useRouteMeta } from '@/hooks/use-route-meta';
import { BrandMark } from '@/layouts/shared/BrandMark';
import { MAIN_CONTENT_ID, SkipLink } from '@/layouts/shared/SkipLink';
import { ThemeMenu } from '@/layouts/shared/ThemeMenu';
import { useAppSelector } from '@/store/hooks';
import { selectIsAuthenticated } from '@/store/slices/auth-slice';

import styles from './PublicLayout.module.css';

/** Layout for public pages (landing, error pages) with a simple header and footer. */
export function PublicLayout() {
  useRouteMeta();
  const isAuthenticated = useAppSelector(selectIsAuthenticated);
  const year = new Date().getFullYear();

  return (
    <div className={styles.shell}>
      <SkipLink />
      <header className={styles.header}>
        <BrandMark to={ROUTES.HOME} />
        <nav aria-label="Account" className={styles.nav}>
          <ThemeMenu />
          <Link to={isAuthenticated ? ROUTES.DASHBOARD : ROUTES.LOGIN} className={styles.navLink}>
            {isAuthenticated ? 'Go to dashboard' : 'Sign in'}
          </Link>
        </nav>
      </header>
      <main id={MAIN_CONTENT_ID} className={styles.main} tabIndex={-1}>
        <Outlet />
      </main>
      <footer className={styles.footer}>
        © {year} {env.appName}
      </footer>
    </div>
  );
}
