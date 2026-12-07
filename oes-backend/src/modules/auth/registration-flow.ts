import type { Response } from 'express';

import { AppError } from '../../common/errors/app-error.js';
import { REGISTRATION_FLOW_COOKIE } from '../../common/security/cookies.js';
import type { RequestLike } from '../../common/security/session.js';
import type { AppConfig } from '../../config/index.js';

/**
 * Registration-flow credential (OES-34). After `POST /register` (or a login refused only for
 * missing contact verification) the browser receives a signed, HttpOnly, SameSite=Strict
 * cookie that names the account and an expiry. The OTP endpoints identify the student ONLY from
 * this cookie: a client-sent student id is never trusted. The signature (HMAC with
 * COOKIE_SECRET, checked by cookie-parser) makes it unforgeable.
 */
export interface RegistrationFlow {
  readonly userId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function issueRegistrationFlowCookie(
  response: Response,
  config: AppConfig,
  userId: string,
  now: Date = new Date(),
): void {
  const ttlSeconds = config.auth.registration.flowTtlMinutes * 60;
  const expiresAt = Math.floor(now.getTime() / 1000) + ttlSeconds;
  response.cookie(REGISTRATION_FLOW_COOKIE, `${userId}.${String(expiresAt)}`, {
    signed: true,
    httpOnly: true,
    sameSite: config.server.crossSiteCookies ? 'none' : 'strict',
    secure: config.server.requireHttps || config.server.crossSiteCookies,
    // Sent only to the API, never to other paths on the host.
    path: config.server.apiPrefix,
    // Express takes milliseconds (Set-Cookie Max-Age is still emitted in seconds).
    maxAge: ttlSeconds * 1000,
  });
}

/** The student this browser registered. Throws 401 when the cookie is missing, forged or expired. */
export function readRegistrationFlow(
  request: Pick<RequestLike, 'signedCookies'>,
  now: Date = new Date(),
): RegistrationFlow {
  // cookie-parser: undefined when absent, false when the signature does not verify.
  const value: unknown = (request.signedCookies as Record<string, unknown>)[
    REGISTRATION_FLOW_COOKIE
  ];
  if (typeof value !== 'string') throw AppError.unauthenticated();
  const [userId = '', expiresAt = ''] = value.split('.');
  const expiresAtMs = Number(expiresAt) * 1000;
  if (!UUID.test(userId) || !Number.isFinite(expiresAtMs) || expiresAtMs <= now.getTime()) {
    throw AppError.unauthenticated();
  }
  return { userId };
}
