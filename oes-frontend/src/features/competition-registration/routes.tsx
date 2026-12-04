import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { COMPETITION_REGISTRATION_PATTERN } from './paths';

/**
 * Students only. `students:read` lets the form prefill from the profile. Usability only: the
 * backend authorizes the registration and scopes it to the signed-in student.
 */
const ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['students:read'],
};

/** Competition registration: a signed-in student enrolls in an exam, then pays its fee. */
export const competitionRegistrationModule: FeatureModule = {
  id: 'competition-registration',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: COMPETITION_REGISTRATION_PATTERN,
          handle: { title: 'Competition registration', breadcrumb: 'Competition registration' },
          lazy: async () => ({
            Component: (await import('./pages/CompetitionRegistrationPage'))
              .CompetitionRegistrationPage,
          }),
        },
      ],
    },
  ],
};
