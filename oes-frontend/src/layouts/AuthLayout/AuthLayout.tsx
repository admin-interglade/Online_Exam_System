import { useState } from 'react';
import { Outlet } from 'react-router';

import { ROUTES } from '@/app/routes/paths';
import { useRouteMeta } from '@/hooks/use-route-meta';
import { BrandMark } from '@/layouts/shared/BrandMark';
import { MaintenanceBanner } from '@/layouts/shared/MaintenanceBanner';
import { MAIN_CONTENT_ID, SkipLink } from '@/layouts/shared/SkipLink';
import { ThemeMenu } from '@/layouts/shared/ThemeMenu';
import { cn } from '@/utils/class-names';

import { AuthHeroContext, type AuthHeroCopy, DEFAULT_AUTH_HERO } from './auth-hero';
import { AuthHeroPanel } from './AuthHeroPanel';

import styles from './AuthLayout.module.css';

/**
 * Layout for sign-in and other signed-out account pages: a brand panel with the page's
 * headline on the left and the form on a warm, decorated surface on the right. Routes that
 * set `handle.wideCard` (long forms such as registration) skip the panel and use a wide card.
 */
export function AuthLayout() {
  const { wideCard } = useRouteMeta();
  const [hero, setHero] = useState<AuthHeroCopy | null>(null);

  return (
    <AuthHeroContext value={setHero}>
      <div className={cn(styles.shell, wideCard && styles.shellWide)}>
        <SkipLink />
        {!wideCard && <AuthHeroPanel copy={hero ?? DEFAULT_AUTH_HERO} />}
        <div className={styles.content}>
          <div className={styles.decor} aria-hidden="true">
            <span className={styles.decoBlue} />
            <span className={styles.decoYellow} />
            <span className={styles.decoPeach} />
            <span className={styles.decoRing} />
            <span className={styles.decoPlus}>+</span>
            <span className={styles.decoDivide}>÷</span>
          </div>
          <header className={styles.topBar}>
            {wideCard && <BrandMark to={ROUTES.HOME} />}
            <ThemeMenu />
          </header>
          <MaintenanceBanner />
          <main id={MAIN_CONTENT_ID} className={styles.main} tabIndex={-1}>
            <div className={wideCard ? styles.card : styles.column}>
              <Outlet />
            </div>
          </main>
        </div>
      </div>
    </AuthHeroContext>
  );
}
