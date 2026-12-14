import type { AppModule } from '../module.types.js';

import { examIdentityController } from './exam-identity.controller.js';

/**
 * Pre-exam identity verification (docs/exam-identity-verification-api.md):
 * `/api/v1/student/exams/:examId/identity-verification`. Owns `exam_identity_verifications` and
 * `exam_identity_evidence`. `POST /student/exams/:examId/start` (exam-attempts) asks
 * `identityGateForStart` before it creates an attempt and links the verification to it.
 */
export const examIdentityModule: AppModule = {
  name: 'exam-identity',
  prefix: '/student/exams',
  routes: examIdentityController,
};

export { type GateResult, type IdentityConfig } from './exam-identity.rules.js';
export {
  faceReferenceForAttempt,
  identityGateForStart,
  linkIdentityVerification,
  loadIdentityConfig,
} from './exam-identity.service.js';
