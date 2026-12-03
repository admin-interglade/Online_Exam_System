import { SlidersHorizontal } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { type AccessRequirement } from '@/types/auth';

/** System Settings (oes-backend ADR 0011). */
export const SYSTEM_SETTINGS_PATH = '/app/settings';

/**
 * `configuration:read` from the backend permission matrix (Portal and Organization Admins).
 * Usability only: the backend authorizes every call and needs `configuration:manage` to save.
 */
const ACCESS: AccessRequirement = { allPermissions: ['configuration:read'] };

export const systemSettingsModule: FeatureModule = {
  id: 'system-settings',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: SYSTEM_SETTINGS_PATH,
          handle: { title: 'System settings', breadcrumb: 'System settings' },
          lazy: async () => ({
            Component: (await import('./pages/SystemSettingsPage')).SystemSettingsPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'system-settings',
      label: 'System settings',
      to: SYSTEM_SETTINGS_PATH,
      icon: SlidersHorizontal,
      access: ACCESS,
      order: 80,
    },
  ],
};
