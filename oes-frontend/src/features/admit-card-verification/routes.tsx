import { type FeatureModule } from '@/app/routes/route-handle';
import { LEVEL_3_PATHS } from '@/features/level-3/access';

/** The public admit card check (QR code). No sign-in: the server validates the signed token. */
export const admitCardVerificationModule: FeatureModule = {
  id: 'admit-card-verification',
  routes: [],
  publicRoutes: [
    {
      path: LEVEL_3_PATHS.verifyPattern,
      handle: { title: 'Admit card verification' },
      lazy: async () => ({
        Component: (await import('./pages/VerifyAdmitCardPage')).VerifyAdmitCardPage,
      }),
    },
  ],
};
