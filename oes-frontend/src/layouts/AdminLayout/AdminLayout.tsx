import { Outlet, useNavigation } from 'react-router';
import { Menu, PanelLeftClose, PanelLeftOpen } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { IconButton } from '@/components/buttons/IconButton';
import { Breadcrumbs } from '@/components/common/Breadcrumbs';
import { Drawer } from '@/components/modals/Drawer';
import { mediaUp } from '@/constants/breakpoints';
import { useDisclosure } from '@/hooks/use-disclosure';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useRouteMeta } from '@/hooks/use-route-meta';
import { BrandMark } from '@/layouts/shared/BrandMark';
import { MaintenanceBanner } from '@/layouts/shared/MaintenanceBanner';
import { MAIN_CONTENT_ID, SkipLink } from '@/layouts/shared/SkipLink';
import { ThemeMenu } from '@/layouts/shared/ThemeMenu';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectSidebarCollapsed, sidebarToggled } from '@/store/slices/ui-slice';
import { cn } from '@/utils/class-names';

import { HeaderActions } from './HeaderActions';
import { SessionTimeoutGuard } from './SessionTimeoutGuard';
import { SidebarNav } from './SidebarNav';
import { UserMenu } from './UserMenu';

import styles from './AdminLayout.module.css';

/**
 * Authenticated application shell: top header, collapsible sidebar on desktop, navigation
 * drawer on mobile, breadcrumbs from route handles, and the routed page.
 */
export function AdminLayout() {
  const dispatch = useAppDispatch();
  const collapsed = useAppSelector(selectSidebarCollapsed);
  const isDesktop = useMediaQuery(mediaUp('lg'));
  const mobileNav = useDisclosure();
  const { breadcrumbs } = useRouteMeta();
  const isNavigating = useNavigation().state === 'loading';

  return (
    <div className={cn(styles.shell, collapsed && styles.collapsed)}>
      <SkipLink />
      {isNavigating && (
        <div className={styles.progress} role="progressbar" aria-label="Loading page" />
      )}

      <header className={styles.header}>
        {isDesktop ? (
          <IconButton
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            icon={
              collapsed ? (
                <PanelLeftOpen aria-hidden="true" />
              ) : (
                <PanelLeftClose aria-hidden="true" />
              )
            }
            onClick={() => dispatch(sidebarToggled())}
          />
        ) : (
          <IconButton
            aria-label="Open navigation"
            aria-expanded={mobileNav.isOpen}
            icon={<Menu aria-hidden="true" />}
            onClick={mobileNav.open}
          />
        )}
        <BrandMark to={ROUTES.DASHBOARD} compactOnSmall />
        <div className={styles.headerActions}>
          <HeaderActions />
          <ThemeMenu />
          <UserMenu />
        </div>
      </header>

      {isDesktop && (
        <aside className={styles.sidebar} aria-label="Sidebar">
          <SidebarNav collapsed={collapsed} />
        </aside>
      )}

      {!isDesktop && (
        <Drawer open={mobileNav.isOpen} onClose={mobileNav.close} title="Navigation" side="start">
          <SidebarNav onNavigate={mobileNav.close} />
        </Drawer>
      )}

      <main id={MAIN_CONTENT_ID} className={styles.main} tabIndex={-1}>
        <MaintenanceBanner />
        <div className={styles.content}>
          {breadcrumbs.length > 1 && <Breadcrumbs items={breadcrumbs} />}
          <Outlet />
        </div>
      </main>
      <SessionTimeoutGuard />
    </div>
  );
}
