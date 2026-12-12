import { MessageCircle } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { WHATSAPP_TEMPLATE_PATHS } from './paths';

/**
 * Portal Admins with `message-templates:read`. Usability only: the backend authorizes every
 * call, and a template's approval status comes from the provider alone.
 */
const ACCESS: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN],
  allPermissions: ['message-templates:read'],
};

export const whatsappTemplatesModule: FeatureModule = {
  id: 'whatsapp-templates',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: WHATSAPP_TEMPLATE_PATHS.list,
          handle: { title: 'WhatsApp templates', breadcrumb: 'WhatsApp templates' },
          lazy: async () => ({
            Component: (await import('./pages/WhatsappTemplatesPage')).WhatsappTemplatesPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'whatsapp-templates',
      label: 'WhatsApp templates',
      to: WHATSAPP_TEMPLATE_PATHS.list,
      icon: MessageCircle,
      access: ACCESS,
      order: 81,
    },
  ],
};
