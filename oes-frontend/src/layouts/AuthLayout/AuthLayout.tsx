import { Outlet } from 'react-router';

import { ROUTES } from '@/app/routes/paths';
import { useRouteMeta } from '@/hooks/use-route-meta';
import { BrandMark } from '@/layouts/shared/BrandMark';
import { MaintenanceBanner } from '@/layouts/shared/MaintenanceBanner';
import { MAIN_CONTENT_ID, SkipLink } from '@/layouts/shared/SkipLink';
import { ThemeMenu } from '@/layouts/shared/ThemeMenu';
import { cn } from '@/utils/class-names';

import styles from './AuthLayout.module.css';

/** Centered single-card layout for sign-in and other unauthenticated account pages. */
export function AuthLayout() {
  const { wideCard } = useRouteMeta();
  return (
    <div className={styles.shell}>
      <SkipLink />
      <header className={styles.header}>
        <BrandMark to={ROUTES.HOME} />
        <ThemeMenu />
      </header>
      <MaintenanceBanner />
      <main id={MAIN_CONTENT_ID} className={styles.main} tabIndex={-1}>
        <div className={cn(styles.card, wideCard && styles.wide)}>
          <Outlet />
        </div>
      </main>
    </div>
  );
}
