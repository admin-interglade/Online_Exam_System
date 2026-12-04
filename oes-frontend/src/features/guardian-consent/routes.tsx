import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { GUARDIAN_CONSENT_PATH } from './paths';

/**
 * Guardian consent at a student's first sign-in (ADR 0013): students under the consent age who
 * were registered by their school. Usability only: the backend scopes it to the signed-in student.
 * Not in the navigation: the student dashboard shows a prompt while consent is pending.
 */
const ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['students:read'],
};

export const guardianConsentModule: FeatureModule = {
  id: 'guardian-consent',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: GUARDIAN_CONSENT_PATH,
          handle: { title: 'Guardian consent', breadcrumb: 'Guardian consent' },
          lazy: async () => ({
            Component: (await import('./GuardianConsentPage')).GuardianConsentPage,
          }),
        },
      ],
    },
  ],
};
