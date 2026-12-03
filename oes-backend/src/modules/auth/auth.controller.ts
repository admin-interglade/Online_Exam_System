import type { AppDependencies } from '../../app.js';
import { AppError } from '../../common/errors/app-error.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAuth } from '../../middleware/auth.js';
import { createRateLimiter } from '../../middleware/security.js';

import {
  registerStudentBodySchema,
  registrationOptionsSchema,
  registrationResultSchema,
} from './auth.schemas.js';
import {
  channelStateSchema,
  resendOtpBodySchema,
  sendOtpBodySchema,
  sendOtpResultSchema,
  verificationStatusSchema,
  verifyOtpBodySchema,
  verifyOtpResultSchema,
} from './contact-verification.schemas.js';
import { ContactVerificationService } from './contact-verification.service.js';
import { authSessionSchema, loginBodySchema } from './login.schemas.js';
import { LoginService } from './login.service.js';
import {
  changePasswordBodySchema,
  changePasswordResultSchema,
  forgotPasswordBodySchema,
  forgotPasswordResultSchema,
  resetPasswordBodySchema,
  resetPasswordResultSchema,
} from './password-reset.schemas.js';
import { PasswordResetService } from './password-reset.service.js';
import { RegistrationService } from './registration.service.js';
import { issueRegistrationFlowCookie, readRegistrationFlow } from './registration-flow.js';
import { SchoolAdminAccountsService } from './school-admin-accounts.service.js';
import {
  acceptInvitationBodySchema,
  acceptInvitationResultSchema,
} from './school-admins.schemas.js';

/**
 * HTTP layer for the auth module: registration (OES-33), verification (OES-34), login (OES-35),
 * password recovery and change (R3, R4, R5).
 */
export function authController(api: ApiRouter, deps: AppDependencies): void {
  const { config, db, audit, passwordHasher, integrations, tenantSettings, logger } = deps;
  const registration = new RegistrationService({
    db,
    audit,
    passwordHasher,
    organizationId: config.auth.registration.organizationId,
  });
  const verification = new ContactVerificationService({
    db,
    audit,
    integrations,
    tenantSettings,
    config,
    logger,
  });
  const login = new LoginService({
    db,
    audit,
    passwordHasher,
    config,
    contactVerification: verification,
    tenantSettings,
  });
  const passwordReset = new PasswordResetService({
    db,
    audit,
    integrations,
    passwordHasher,
    config,
    logger,
  });

  const invitations = new SchoolAdminAccountsService({
    db,
    audit,
    integrations,
    passwordHasher,
    config,
    logger,
  });

  const tags = ['auth'];
  const errorResponses = { ...standardErrorResponses, 503: errorResponseSchema };
  const otpErrorResponses = {
    ...standardErrorResponses,
    409: errorResponseSchema,
    502: errorResponseSchema,
  };
  // OTP routes authenticate with the signed registration-flow cookie (see registration-flow.ts).
  const flowSecurity = [{ registrationFlowCookie: [] }];
  const sessionCookie = config.security.session.cookieName;
  const sessionCookieBase = {
    httpOnly: true,
    secure: config.server.requireHttps,
    sameSite: 'lax' as const,
    path: '/',
  };

  // Stricter per-IP limits than the global one (each limiter keeps its own counters).
  const registerLimit = createRateLimiter(config.auth.registration.rateLimit);
  const loginLimit = createRateLimiter(config.auth.login.rateLimit);
  const sendOtpLimit = createRateLimiter(config.auth.otp.rateLimit);
  const resendOtpLimit = createRateLimiter(config.auth.otp.rateLimit);
  const verifyOtpLimit = createRateLimiter(config.auth.otp.rateLimit);
  const forgotPasswordLimit = createRateLimiter(config.auth.passwordReset.rateLimit);
  const resetPasswordLimit = createRateLimiter(config.auth.passwordReset.rateLimit);
  const changePasswordLimit = createRateLimiter(config.auth.passwordReset.rateLimit);
  const acceptInvitationLimit = createRateLimiter(config.auth.invitations.rateLimit);

  // PUBLIC: anonymous visitors need the school, grade and gender lists to fill in the form.
  // Read-only, no personal data; covered by the global rate limit.
  api.get(
    '/registration-options',
    {
      schema: {
        tags,
        summary: 'Options for the student registration form',
        response: { 200: dataResponseSchema(registrationOptionsSchema), ...errorResponses },
      },
    },
    async () => ok(await registration.getOptions()),
  );

  // PUBLIC: self-registration creates the account, so there is no session yet. Protected by a
  // stricter per-IP rate limit, strict body validation, and duplicate checks. Sets the signed
  // registration-flow cookie that authorizes contact verification (OES-34).
  api.post(
    '/register',
    {
      preHandler: registerLimit,
      schema: {
        tags,
        summary: 'Register a student account (status: Pending Payment)',
        body: registerStudentBodySchema,
        response: {
          201: dataResponseSchema(registrationResultSchema),
          409: errorResponseSchema,
          ...errorResponses,
        },
      },
    },
    async (request, response) => {
      const result = await registration.register(request.body);
      issueRegistrationFlowCookie(response, config, result.accountId);
      response.status(201);
      return ok(result);
    },
  );

  // REGISTRATION FLOW: identified by the registration-flow cookie (401 without it).
  api.get(
    '/verification-status',
    {
      schema: {
        tags,
        security: flowSecurity,
        summary: 'Contact verification state for the student being registered',
        response: { 200: dataResponseSchema(verificationStatusSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await verification.getStatus(readRegistrationFlow(request).userId)),
  );

  api.post(
    '/send-otp',
    {
      preHandler: sendOtpLimit,
      schema: {
        tags,
        security: flowSecurity,
        summary: 'sendOtp: issue the first code for a contact method',
        body: sendOtpBodySchema,
        response: { 200: dataResponseSchema(sendOtpResultSchema), ...otpErrorResponses },
      },
    },
    async (request) =>
      ok(await verification.sendOtp(readRegistrationFlow(request).userId, request.body.type)),
  );

  api.post(
    '/resend-otp',
    {
      preHandler: resendOtpLimit,
      schema: {
        tags,
        security: flowSecurity,
        summary: 'resendOtp: replace the code (cooldown and resend limit apply)',
        body: resendOtpBodySchema,
        response: { 200: dataResponseSchema(channelStateSchema), ...otpErrorResponses },
      },
    },
    async (request) =>
      ok(
        await verification.resendOtp(
          readRegistrationFlow(request).userId,
          request.body.verificationId,
        ),
      ),
  );

  api.post(
    '/verify-otp',
    {
      preHandler: verifyOtpLimit,
      schema: {
        tags,
        security: flowSecurity,
        summary: 'verifyOtp: check a code and mark the contact method verified',
        body: verifyOtpBodySchema,
        response: { 200: dataResponseSchema(verifyOtpResultSchema), ...otpErrorResponses },
      },
    },
    async (request) =>
      ok(
        await verification.verifyOtp(
          readRegistrationFlow(request).userId,
          request.body.verificationId,
          request.body.otp,
        ),
      ),
  );

  // PUBLIC (R2): signing in is how a session starts. Strict per-IP rate limit, per-account
  // lockout, generic errors, and a login event for every attempt.
  api.post(
    '/login',
    {
      preHandler: loginLimit,
      schema: {
        tags,
        summary: 'Sign in with email, mobile number or username and password',
        body: loginBodySchema,
        response: {
          200: dataResponseSchema(authSessionSchema),
          423: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      const cookies = request.cookies as Record<string, unknown>;
      const existing = cookies[sessionCookie];
      const outcome = await login.login(request.body, {
        ip: request.ip ?? null,
        userAgent: request.headers['user-agent'] ?? null,
        existingToken: typeof existing === 'string' ? existing : undefined,
      });
      if (outcome.kind === 'verification-required') {
        // Correct password, contacts not verified: no session, but the student may finish
        // verification (OES-34) from this browser.
        issueRegistrationFlowCookie(response, config, outcome.userId);
        throw new AppError('CONTACT_VERIFICATION_REQUIRED');
      }
      response.cookie(sessionCookie, outcome.token, {
        ...sessionCookieBase,
        // Express takes milliseconds; without maxAge it is a browser-session cookie.
        ...(outcome.cookieMaxAgeSeconds ? { maxAge: outcome.cookieMaxAgeSeconds * 1000 } : {}),
      });
      return ok(outcome.session);
    },
  );

  // R7: the signed-in user, rebuilt from the database (roles and permissions are never taken
  // from the client).
  api.get(
    '/me',
    {
      preHandler: requireAuth,
      schema: {
        tags,
        security: [{ sessionCookie: [] }],
        summary: 'The signed-in user, roles and permissions',
        response: { 200: dataResponseSchema(authSessionSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await login.currentUser(await authenticate(request))),
  );

  // R6 PUBLIC: idempotent, so a stale or missing session still gets its cookie cleared.
  // Cross-site calls are blocked by the CSRF origin check whenever the session cookie is sent.
  api.post(
    '/logout',
    {
      schema: {
        tags,
        summary: 'Sign out: revoke the session and clear its cookie',
        response: standardErrorResponses,
      },
    },
    async (request, response) => {
      const cookies = request.cookies as Record<string, unknown>;
      const token = cookies[sessionCookie];
      await login.logout(typeof token === 'string' ? token : undefined);
      response.clearCookie(sessionCookie, sessionCookieBase);
      response.status(204);
      return undefined;
    },
  );

  // R3 PUBLIC: a user who forgot the password has no session. Always 202 with the same body
  // (no account enumeration); the per-IP limit here plus per-account limits in the service.
  api.post(
    '/forgot-password',
    {
      preHandler: forgotPasswordLimit,
      schema: {
        tags,
        summary: 'Start password recovery: email reset link or SMS code',
        body: forgotPasswordBodySchema,
        response: {
          202: dataResponseSchema(forgotPasswordResultSchema),
          ...standardErrorResponses,
        },
      },
    },
    (request, response) => {
      response.status(202);
      return ok(passwordReset.requestReset(request.body, { ip: request.ip ?? null }));
    },
  );

  // R4 PUBLIC with a reset credential: the link token or the SMS code is the proof. One
  // generic error for unknown, wrong, expired and used credentials. Ends every session and
  // clears this browser's session cookie; the user signs in again with the new password.
  api.post(
    '/reset-password',
    {
      preHandler: resetPasswordLimit,
      schema: {
        tags,
        summary: 'Set a new password with a reset link token or SMS code',
        body: resetPasswordBodySchema,
        response: { 200: dataResponseSchema(resetPasswordResultSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      await passwordReset.resetPassword(request.body, { ip: request.ip ?? null });
      response.clearCookie(sessionCookie, sessionCookieBase);
      return ok({ status: 'PASSWORD_RESET' as const, nextStep: 'SIGN_IN' as const });
    },
  );

  // R5: signed-in users change their password with the current one. Other sessions end.
  api.put(
    '/change-password',
    {
      preHandler: [requireAuth, changePasswordLimit],
      schema: {
        tags,
        security: [{ sessionCookie: [] }],
        summary: 'Change the password of the signed-in user',
        body: changePasswordBodySchema,
        response: {
          200: dataResponseSchema(changePasswordResultSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) =>
      ok(await passwordReset.changePassword(await authenticate(request), request.body)),
  );

  // PUBLIC with an invitation token (ADR 0008): the emailed link is the proof. One generic error
  // for unknown, expired and used tokens. Signs nobody in; the admin signs in afterwards.
  api.post(
    '/invitations/accept',
    {
      preHandler: acceptInvitationLimit,
      schema: {
        tags,
        summary: 'Accept an admin invitation by choosing a password',
        body: acceptInvitationBodySchema,
        response: {
          200: dataResponseSchema(acceptInvitationResultSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      await invitations.accept(request.body);
      response.clearCookie(sessionCookie, sessionCookieBase);
      return ok({ status: 'INVITATION_ACCEPTED' as const, nextStep: 'SIGN_IN' as const });
    },
  );
}
