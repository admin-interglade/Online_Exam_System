import { MessageSquareText } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { SMS_TEMPLATE_PATHS } from './paths';

/**
 * Portal Admins with `message-templates:read`. Usability only: the backend authorizes every call
 * (changes need `message-templates:manage`) and validates a template before it activates it.
 */
const ACCESS: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN],
  allPermissions: ['message-templates:read'],
};

const formPage = async () => ({
  Component: (await import('./pages/SmsTemplateFormPage')).SmsTemplateFormPage,
});

export const smsTemplatesModule: FeatureModule = {
  id: 'sms-templates',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: SMS_TEMPLATE_PATHS.list,
          handle: { title: 'SMS templates', breadcrumb: 'SMS templates' },
          lazy: async () => ({
            Component: (await import('./pages/SmsTemplateListPage')).SmsTemplateListPage,
          }),
        },
        {
          path: SMS_TEMPLATE_PATHS.create,
          handle: { title: 'New SMS template', breadcrumb: 'New template' },
          lazy: formPage,
        },
        {
          path: SMS_TEMPLATE_PATHS.detailPattern,
          handle: { title: 'SMS template', breadcrumb: 'SMS template' },
          lazy: async () => ({
            Component: (await import('./pages/SmsTemplateDetailsPage')).SmsTemplateDetailsPage,
          }),
        },
        {
          path: SMS_TEMPLATE_PATHS.editPattern,
          handle: { title: 'Edit SMS template', breadcrumb: 'Edit template' },
          lazy: formPage,
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'sms-templates',
      label: 'SMS templates',
      to: SMS_TEMPLATE_PATHS.list,
      icon: MessageSquareText,
      access: ACCESS,
      order: 80,
    },
  ],
};
