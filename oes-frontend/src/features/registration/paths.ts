import { ROUTES } from '@/app/routes/paths';
import { type RegistrationResult } from '@/types/registration';

/** Paths owned by the registration feature (ROUTES.REGISTER is the entry point). */
export const REGISTRATION_PATHS = {
  /** Contact verification (OES-34). Reachable only with the registration-flow cookie. */
  VERIFY: ROUTES.REGISTER_VERIFY,
} as const;

/** Location state passed from the registration form to the verification page. */
export interface VerifyPageState {
  registration?: RegistrationResult;
}
