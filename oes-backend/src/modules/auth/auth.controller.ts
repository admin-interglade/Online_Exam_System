import type { Response } from 'express';

import type { AppDependencies } from '../../app.js';
import { AppError } from '../../common/errors/app-error.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import {
  accessCookieOptions,
  refreshCookieOptions,
  type RequestLike,
} from '../../common/security/session.js';
import { authenticate, requireAuth } from '../../middleware/auth.js';
import { createRateLimiter } from '../../middleware/security.js';
import { getRequestContext } from '../../observability/request-context.js';
import { deviceFingerprintOf } from '../exams/index.js';

import {
  registerStudentBodySchema,
  registrationOptionsSchema,
  registrationResultSchema,
} from './auth.schemas.js';
import {
  channelStateSchema,
  mobileWidgetTargetSchema,
  resendOtpBodySchema,
  sendOtpBodySchema,
  sendOtpResultSchema,
  verificationStatusSchema,
  verifyMobileWidgetBodySchema,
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
import {
  type IssuedTokens,
  presentedToken,
  type PresentedTokens,
  SessionService,
} from './session.service.js';

/**
 * HTTP layer for the auth module: registration (OES-33), verification (OES-34), login (OES-35),
 * password recovery and change (R3, R4, R5), and session management (ADR 0007: access and
 * refresh tokens, refresh through R7, revocation on logout).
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
  const sessions = new SessionService({ db, audit, config, tenantSettings, logger });
  const login = new LoginService({
    db,
    audit,
    passwordHasher,
    config,
    contactVerification: verification,
    tenantSettings,
    sessions,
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
  const { cookieName: accessCookie, refreshCookieName: refreshCookie } = config.security.session;
  const sessionSecurity = [{ sessionCookie: [] }];

  /** The tokens this request carries (cookies only; never from headers, query or body). */
  const presented = (request: Pick<RequestLike, 'cookies'>): PresentedTokens => {
    const cookies = request.cookies as Record<string, unknown>;
    return {
      accessToken: presentedToken(cookies[accessCookie]),
      refreshToken: presentedToken(cookies[refreshCookie]),
    };
  };
  const setSessionCookies = (response: Response, tokens: IssuedTokens) => {
    response.cookie(
      accessCookie,
      tokens.accessToken,
      accessCookieOptions(config, tokens.accessCookieMaxAgeMs),
    );
    response.cookie(
      refreshCookie,
      tokens.refreshToken,
      refreshCookieOptions(config, tokens.refreshCookieMaxAgeMs),
    );
  };
  const clearSessionCookies = (response: Response) => {
    response.clearCookie(accessCookie, accessCookieOptions(config));
    response.clearCookie(refreshCookie, refreshCookieOptions(config));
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

  api.get(
    '/mobile-widget-target',
    {
      preHandler: sendOtpLimit,
      schema: {
        tags,
        security: flowSecurity,
        summary: 'The registered mobile number the MSG91 OTP widget sends the code to',
        response: {
          200: dataResponseSchema(mobileWidgetTargetSchema),
          ...otpErrorResponses,
          503: errorResponseSchema,
        },
      },
    },
    async (request) =>
      ok(await verification.mobileWidgetTarget(readRegistrationFlow(request).userId)),
  );

  // MSG91 OTP widget: the browser verifies the SMS code with MSG91 and sends the widget's access
  // token here; the server checks it with MSG91 and that the verified number is the student's.
  api.post(
    '/verify-mobile-widget',
    {
      preHandler: verifyOtpLimit,
      schema: {
        tags,
        security: flowSecurity,
        summary: 'Mark the mobile number verified with an MSG91 OTP widget access token',
        body: verifyMobileWidgetBodySchema,
        response: {
          200: dataResponseSchema(verifyOtpResultSchema),
          ...otpErrorResponses,
          503: errorResponseSchema,
        },
      },
    },
    async (request) =>
      ok(
        await verification.verifyMobileWithWidget(
          readRegistrationFlow(request).userId,
          request.body.accessToken,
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
          409: errorResponseSchema,
          423: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      const outcome = await login.login(request.body, {
        ip: request.ip ?? null,
        userAgent: request.headers['user-agent'] ?? null,
        fingerprint: deviceFingerprintOf(request.headers),
        existing: presented(request),
      });
      if (outcome.kind === 'verification-required') {
        // Correct password, contacts not verified: no session, but the student may finish
        // verification (OES-34) from this browser.
        issueRegistrationFlowCookie(response, config, outcome.userId);
        throw new AppError('CONTACT_VERIFICATION_REQUIRED');
      }
      setSessionCookies(response, outcome.tokens);
      return ok(outcome.session);
    },
  );

  // R7 AUTHENTICATED (access token, or refresh token when the access token has expired): the
  // signed-in user, rebuilt from the database (roles and permissions are never taken from the
  // client). This is also where the app renews an expired access token (ADR 0007): the
  // refresh cookie is checked server-side (revocation, idle and absolute expiry, account
  // status) and rotated, and replaying an already rotated refresh token revokes the session.
  // No separate refresh endpoint exists in the approved API reference.
  api.get(
    '/me',
    {
      schema: {
        tags,
        security: [{ sessionCookie: [] }, { refreshCookie: [] }],
        summary:
          'The signed-in user, roles, permissions and session policy (renews the access token)',
        response: { 200: dataResponseSchema(authSessionSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      try {
        return ok(await login.currentUser(await authenticate(request)));
      } catch (error) {
        if (!(error instanceof AppError) || error.code !== 'UNAUTHENTICATED') throw error;
      }
      const outcome = await sessions.refresh(presented(request).refreshToken);
      if (outcome.kind === 'invalid') {
        // Expired, revoked or unknown: drop the stale cookies so the browser stops sending them.
        clearSessionCookies(response);
        throw AppError.unauthenticated();
      }
      if (outcome.kind === 'rotated') setSessionCookies(response, outcome.tokens);
      // `concurrent`: another tab's refresh already set the new cookies in this browser.
      request.principal = outcome.principal;
      const context = getRequestContext();
      if (context) context.principal = outcome.principal;
      return ok(await login.currentUser(outcome.principal));
    },
  );

  // R6: ends the session server-side, identified by either cookie (an expired access token
  // still identifies it), then clears both cookies. Idempotent, so a stale or missing session
  // still gets its cookies cleared and the call never fails for the user. Cross-site calls
  // are blocked by the CSRF origin check whenever a session cookie is sent.
  api.post(
    '/logout',
    {
      schema: {
        tags,
        security: [{ sessionCookie: [] }, { refreshCookie: [] }],
        summary: 'Sign out: revoke the session and clear its cookies',
        response: standardErrorResponses,
      },
    },
    async (request, response) => {
      await login.logout(presented(request));
      clearSessionCookies(response);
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
      clearSessionCookies(response);
      return ok({ status: 'PASSWORD_RESET' as const, nextStep: 'SIGN_IN' as const });
    },
  );

  // R5: signed-in users change their password with the current one. Other sessions end; this
  // one gets fresh tokens (or ends too, when AUTH_PASSWORD_CHANGE_SIGN_OUT_CURRENT is set).
  api.put(
    '/change-password',
    {
      preHandler: [requireAuth, changePasswordLimit],
      schema: {
        tags,
        security: sessionSecurity,
        summary: 'Change the password of the signed-in user',
        body: changePasswordBodySchema,
        response: {
          200: dataResponseSchema(changePasswordResultSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      const principal = await authenticate(request);
      const result = await passwordReset.changePassword(principal, request.body);
      if (result.nextStep === 'CONTINUE') {
        const tokens = await sessions.rotate(principal.sessionId);
        if (tokens) {
          setSessionCookies(response, tokens);
          return ok(result);
        }
      }
      clearSessionCookies(response);
      return ok({ ...result, nextStep: 'SIGN_IN' as const });
    },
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
      clearSessionCookies(response);
      return ok({ status: 'INVITATION_ACCEPTED' as const, nextStep: 'SIGN_IN' as const });
    },
  );
}
