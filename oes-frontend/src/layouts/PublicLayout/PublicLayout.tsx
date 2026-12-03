import { Outlet, ScrollRestoration } from 'react-router';

import { useRouteMeta } from '@/hooks/use-route-meta';
import { MaintenanceBanner } from '@/layouts/shared/MaintenanceBanner';
import { MAIN_CONTENT_ID, SkipLink } from '@/layouts/shared/SkipLink';
import { cn } from '@/utils/class-names';

import { PublicFooter } from './PublicFooter';
import { PublicHeader } from './PublicHeader';

import styles from './PublicLayout.module.css';

/**
 * Layout for public pages (landing, information, legal and error pages). Routes that set
 * `handle.fullBleed` (the landing page) span the viewport; the rest sit in a centred column.
 */
export function PublicLayout() {
  const { fullBleed } = useRouteMeta();

  return (
    <div className={styles.shell}>
      <SkipLink />
      <PublicHeader />
      <MaintenanceBanner />
      <main
        id={MAIN_CONTENT_ID}
        className={cn(styles.main, !fullBleed && styles.contained)}
        tabIndex={-1}
      >
        <Outlet />
      </main>
      <PublicFooter />
      <ScrollRestoration />
    </div>
  );
}
