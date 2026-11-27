import { Outlet } from 'react-router';

import { ROUTES } from '@/app/routes/paths';
import { useRouteMeta } from '@/hooks/use-route-meta';
import { BrandMark } from '@/layouts/shared/BrandMark';
import { MAIN_CONTENT_ID, SkipLink } from '@/layouts/shared/SkipLink';
import { ThemeMenu } from '@/layouts/shared/ThemeMenu';

import styles from './AuthLayout.module.css';

/** Centered single-card layout for sign-in and other unauthenticated account pages. */
export function AuthLayout() {
  useRouteMeta();
  return (
    <div className={styles.shell}>
      <SkipLink />
      <header className={styles.header}>
        <BrandMark to={ROUTES.HOME} />
        <ThemeMenu />
      </header>
      <main id={MAIN_CONTENT_ID} className={styles.main} tabIndex={-1}>
        <div className={styles.card}>
          <Outlet />
        </div>
      </main>
    </div>
  );
}
