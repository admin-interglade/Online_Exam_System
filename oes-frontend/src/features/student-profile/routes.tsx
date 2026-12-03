import { UserRound } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/** Student profile (R8, R9, R5). */
export const STUDENT_PROFILE_PATH = '/app/student/profile';

/**
 * Students only, holding `students:read` (scope: self) from the backend permission matrix.
 * Usability only: the backend authorizes R8/R9 itself and scopes them to the signed-in student.
 */
const ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['students:read'],
};

export const studentProfileModule: FeatureModule = {
  id: 'student-profile',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: STUDENT_PROFILE_PATH,
          handle: { title: 'My profile', breadcrumb: 'My profile' },
          lazy: async () => ({
            Component: (await import('./pages/StudentProfilePage')).StudentProfilePage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'student-profile',
      label: 'My profile',
      to: STUDENT_PROFILE_PATH,
      icon: UserRound,
      access: ACCESS,
      order: 90,
    },
  ],
};
