import type { RequestHandler } from 'express';

import { authenticate } from '../../middleware/auth.js';
import type { AppModule } from '../module.types.js';

import { authController } from './auth.controller.js';
import { ContactVerificationService } from './contact-verification.service.js';

/** Public surface of the auth module: `/api/v1/auth/*`. */
export const authModule: AppModule = {
  name: 'auth',
  prefix: '/auth',
  routes: authController,
};

export {
  ADMIN_STATUSES,
  type AdminRole,
  type AdminStatus,
  ADMIN_ROLES as CENTRAL_ADMIN_ROLES,
} from './admin-accounts.rules.js';
export {
  adminStatusChangeBodySchema,
  adminStatusChangeResultSchema,
  adminUserIdParamsSchema,
  adminUserPageSchema,
  adminUserSchema,
  noQuerySchema as adminUsersNoQuerySchema,
  inviteAdminUserBodySchema,
  inviteAdminUserResultSchema,
  listAdminUsersQuerySchema,
  updateAdminUserBodySchema,
} from './admin-accounts.schemas.js';
export { AdminAccountsService } from './admin-accounts.service.js';
export {
  type ContactVerificationCheck,
  ContactVerificationService,
} from './contact-verification.service.js';
export {
  DATA_SCOPE_BY_ROLE,
  PERMISSION_MATRIX,
  type PermissionDefinition,
  permissionsForRole,
} from './permission-matrix.js';
export {
  type InvitationDelivery,
  SchoolAdminAccountsService,
  type SchoolRef,
} from './school-admin-accounts.service.js';
export { SchoolAdminManagementService } from './school-admin-management.service.js';
export {
  auditHistorySchema,
  createSchoolAdminAccountBodySchema,
  createSchoolAdminBodySchema,
  createSchoolAdminResultSchema,
  INVITATION_STATUSES,
  listSchoolAdminsQuerySchema,
  passwordResetTriggerResultSchema,
  schoolAdminAccountPageSchema,
  schoolAdminAccountSchema,
  schoolAdminIdParamsSchema,
  schoolAdminParamsSchema,
  schoolAdminSchema,
  statusChangeBodySchema,
  statusChangeResultSchema,
  updateSchoolAdminAccountBodySchema,
} from './school-admins.schemas.js';
export { type DataScope, dataScopeOf, requireScope, type ScopeRequirement } from './scope-guard.js';
export { SessionService } from './session.service.js';
export { ADMIN_ROLES, isAdministrative } from './session-policy.js';
export { DbSessionResolver } from './session-resolver.js';
export { DbSessionStore } from './session-store.js';

/**
 * Route guard for protected STUDENT workflows (OES-34 §5): registration-fee payment and
 * student-only features. Use it as a preHandler (it authenticates first):
 *
 *   api.post('/payments', { preHandler: requireVerifiedContacts }, handler)
 *
 * It answers 403 CONTACT_VERIFICATION_REQUIRED until every required contact method is verified,
 * whatever the frontend shows. Login already refuses unverified students (OES-35).
 */
export const requireVerifiedContacts: RequestHandler = async (request, _response, next) => {
  const principal = await authenticate(request);
  const { db, audit, integrations, tenantSettings, config, logger } = request.deps;
  await new ContactVerificationService({
    db,
    audit,
    integrations,
    tenantSettings,
    config,
    logger,
  }).assertContactVerified(principal.userId);
  next();
};
export { activateStudentAfterFeePayment } from './account-activation.js';
export { AccountInvitationsRepository } from './account-invitations.repository.js';
export { readAgeCutoffDate, resolveAgeAsOf } from './age-basis.js';
export type { InvitationStoredStatus } from './auth.tables.js';
export {
  generateResetToken as generateInvitationToken,
  hashResetToken as hashInvitationToken,
  RESET_TOKEN_PATTERN as INVITATION_TOKEN_PATTERN,
} from './password-reset-secrets.js';
export {
  ACCOUNT_STATUSES,
  type AccountStatus,
  AGE_RANGE,
  calculateAge,
  checkDateOfBirth,
  DATE_OF_BIRTH_MESSAGES,
  type DateOfBirthIssue,
  FIELD_LIMITS,
  type Gender,
  GENDER_LABELS,
  GENDERS,
  GRADES,
  isValidMobile,
  MAX_GRADE,
  MIN_GRADE,
  normalizeMobile,
  todayInTimeZone,
} from './registration.rules.js';
