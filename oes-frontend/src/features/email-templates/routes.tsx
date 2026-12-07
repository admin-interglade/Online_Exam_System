import { MailPlus } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { EMAIL_TEMPLATE_PATHS } from './paths';

/**
 * Portal Admins with `email-templates:read`. Usability only: the backend authorizes every call
 * (changes need `email-templates:manage`) and never returns provider credentials.
 */
const ACCESS: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN],
  allPermissions: ['email-templates:read'],
};

const formPage = async () => ({
  Component: (await import('./pages/TemplateFormPage')).TemplateFormPage,
});

export const emailTemplatesModule: FeatureModule = {
  id: 'email-templates',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: EMAIL_TEMPLATE_PATHS.list,
          handle: { title: 'Email templates', breadcrumb: 'Email templates' },
          lazy: async () => ({
            Component: (await import('./pages/TemplateListPage')).TemplateListPage,
          }),
        },
        {
          path: EMAIL_TEMPLATE_PATHS.create,
          handle: { title: 'New email template', breadcrumb: 'New template' },
          lazy: formPage,
        },
        {
          path: EMAIL_TEMPLATE_PATHS.detailPattern,
          handle: { title: 'Email template', breadcrumb: 'Email template' },
          lazy: async () => ({
            Component: (await import('./pages/TemplateDetailsPage')).TemplateDetailsPage,
          }),
        },
        {
          path: EMAIL_TEMPLATE_PATHS.editPattern,
          handle: { title: 'Edit email template', breadcrumb: 'Edit template' },
          lazy: formPage,
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'email-templates',
      label: 'Email templates',
      to: EMAIL_TEMPLATE_PATHS.list,
      icon: MailPlus,
      access: ACCESS,
      order: 78,
    },
  ],
};
