import { describe, expect, it } from 'vitest';

import { ROLES } from '../../src/common/constants/roles.js';
import { accessCookieOptions, refreshCookieOptions } from '../../src/common/security/session.js';
import { presentedToken } from '../../src/modules/auth/session.service.js';
import {
  evaluateSession,
  idlePolicyFor,
  isAdministrative,
  refreshDecision,
} from '../../src/modules/auth/session-policy.js';
import { SESSION_POLICY_SETTING } from '../../src/modules/system-settings/index.js';
import { testConfig } from '../helpers/test-app.js';

const MINUTE = 60_000;
const T0 = new Date('2026-12-03T10:00:00Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * MINUTE);

const DEFAULTS = {
  standardIdleMinutes: 30,
  rememberMeIdleMinutes: 10_080,
  adminIdleMinutes: 15,
  warningSeconds: 60,
};

describe('idle policy by role (ADR 0007)', () => {
  it('treats Portal, School and Organization Admins as administrative, not students', () => {
    expect(isAdministrative([ROLES.PORTAL_ADMIN])).toBe(true);
    expect(isAdministrative([ROLES.SCHOOL_ADMIN])).toBe(true);
    expect(isAdministrative([ROLES.ORGANIZATION_ADMIN])).toBe(true);
    expect(isAdministrative([ROLES.STUDENT])).toBe(false);
  });

  it('gives admins the admin idle timeout and warning, even with "Remember me"', () => {
    for (const rememberMe of [false, true]) {
      expect(idlePolicyFor([ROLES.SCHOOL_ADMIN], rememberMe, DEFAULTS)).toEqual({
        idleTimeoutMinutes: 15,
        warningSeconds: 60,
        enforced: true,
      });
    }
  });

  it("applies the organization's override", () => {
    expect(
      idlePolicyFor([ROLES.PORTAL_ADMIN], false, DEFAULTS, {
        adminIdleTimeoutMinutes: 5,
        idleWarningSeconds: 120,
      }),
    ).toEqual({ idleTimeoutMinutes: 5, warningSeconds: 120, enforced: true });
  });

  it('never lets the warning reach the whole timeout', () => {
    const policy = idlePolicyFor([ROLES.PORTAL_ADMIN], false, DEFAULTS, {
      adminIdleTimeoutMinutes: 1,
      idleWarningSeconds: 600,
    });
    expect(policy.warningSeconds).toBe(59);
  });

  it('keeps the standard or "Remember me" timeout for students, without the admin timer', () => {
    expect(idlePolicyFor([ROLES.STUDENT], false, DEFAULTS)).toEqual({
      idleTimeoutMinutes: 30,
      warningSeconds: 0,
      enforced: false,
    });
    expect(idlePolicyFor([ROLES.STUDENT], true, DEFAULTS).idleTimeoutMinutes).toBe(10_080);
  });

  it('validates the tenant setting', () => {
    const { schema } = SESSION_POLICY_SETTING;
    expect(schema.safeParse({ adminIdleTimeoutMinutes: 10, idleWarningSeconds: 60 }).success).toBe(
      true,
    );
    expect(schema.safeParse({ adminIdleTimeoutMinutes: 0 }).success).toBe(false);
    expect(schema.safeParse({ adminIdleTimeoutMinutes: 1, idleWarningSeconds: 60 }).success).toBe(
      false,
    );
    expect(schema.safeParse({ adminIdleTimeoutMinutes: 10, extra: true }).success).toBe(false);
  });
});

describe('session validity', () => {
  const session = { lastSeenAt: T0, expiresAt: at(480), idleTimeoutMinutes: 15 };
  const GRACE = 120;

  it('is valid until the idle expiry while there is no activity', () => {
    const verdict = evaluateSession(session, at(14), undefined, GRACE);
    expect(verdict).toMatchObject({ valid: true, validUntil: at(15), examInProgress: false });
    expect(evaluateSession(session, at(15), undefined, GRACE)).toEqual({
      valid: false,
      reason: 'IDLE',
    });
  });

  it('ends at the absolute expiry whatever the activity', () => {
    const active = { ...session, lastSeenAt: at(479) };
    expect(evaluateSession(active, at(480), null, GRACE)).toEqual({
      valid: false,
      reason: 'EXPIRED',
    });
  });

  it('keeps a student sitting an exam signed in until the deadline plus grace, not beyond', () => {
    const deadline = at(90);
    const during = evaluateSession(session, at(60), deadline, GRACE);
    expect(during).toMatchObject({ valid: true, examInProgress: true, validUntil: at(92) });
    expect(evaluateSession(session, at(91.9), deadline, GRACE).valid).toBe(true);
    expect(evaluateSession(session, at(92), deadline, GRACE)).toEqual({
      valid: false,
      reason: 'IDLE',
    });
  });

  it('lets an exam outlast the absolute expiry only up to its deadline', () => {
    const late = { ...session, lastSeenAt: at(470) };
    const deadline = at(500);
    expect(evaluateSession(late, at(495), deadline, 0)).toMatchObject({
      valid: true,
      validUntil: deadline,
    });
    expect(evaluateSession(late, at(500), deadline, 0)).toEqual({
      valid: false,
      reason: 'EXPIRED',
    });
  });
});

describe('refresh-token rotation', () => {
  it('rotates the current token', () => {
    expect(refreshDecision('current', null, T0, 30)).toBe('rotate');
  });

  it('tolerates the replaced token briefly (another tab refreshing at the same time)', () => {
    expect(refreshDecision('previous', T0, new Date(T0.getTime() + 29_000), 30)).toBe('concurrent');
  });

  it('treats the replaced token as a replay after the grace window', () => {
    expect(refreshDecision('previous', T0, new Date(T0.getTime() + 31_000), 30)).toBe('replay');
    expect(refreshDecision('previous', null, T0, 30)).toBe('replay');
  });
});

describe('session cookies', () => {
  const config = testConfig();

  it('keeps the access token HttpOnly and Lax, site-wide', () => {
    expect(accessCookieOptions(config)).toEqual({
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
    });
  });

  it('scopes the refresh token to the auth routes, HttpOnly and Strict', () => {
    expect(refreshCookieOptions(config, 1_000)).toEqual({
      httpOnly: true,
      secure: false,
      sameSite: 'strict',
      path: '/api/v1/auth',
      maxAge: 1_000,
    });
  });

  it('accepts only plausible token values from cookies', () => {
    expect(presentedToken('a'.repeat(43))).toBe('a'.repeat(43));
    expect(presentedToken('')).toBeUndefined();
    expect(presentedToken('a'.repeat(129))).toBeUndefined();
    expect(presentedToken(['a'])).toBeUndefined();
  });
});

describe('session configuration', () => {
  it('has secure defaults', () => {
    const { session } = testConfig().security;
    const { sessionPolicy } = testConfig().auth;
    expect(session.accessTokenTtlMinutes).toBe(15);
    expect(session.refreshCookieName).toBe('oes_refresh');
    expect(sessionPolicy).toEqual({
      adminIdleTimeoutMinutes: 15,
      idleWarningSeconds: 60,
      examGraceSeconds: 120,
      passwordChangeSignsOutCurrent: false,
    });
  });

  it('rejects a refresh cookie that collides with the session cookie or uses __Host-', () => {
    expect(() => testConfig({ SESSION_REFRESH_COOKIE_NAME: 'oes_session' })).toThrow(
      /SESSION_REFRESH_COOKIE_NAME/,
    );
    expect(() => testConfig({ SESSION_REFRESH_COOKIE_NAME: '__Host-oes_refresh' })).toThrow(
      /SESSION_REFRESH_COOKIE_NAME/,
    );
  });
});
