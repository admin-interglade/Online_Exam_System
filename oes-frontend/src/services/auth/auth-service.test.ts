import { parseSessionPolicy, parseSessionUser } from './auth-service';

const SESSION = {
  rememberMe: false,
  expiresAt: '2026-12-03T10:15:00.000Z',
  absoluteExpiresAt: '2026-12-03T18:00:00.000Z',
  idleTimeoutSeconds: 900,
  idleWarningSeconds: 60,
  idleTimeoutEnforced: true,
  examInProgress: false,
};

describe('session policy parsing', () => {
  it('reads the backend session policy', () => {
    expect(parseSessionPolicy(SESSION)).toEqual({
      rememberMe: false,
      expiresAt: Date.parse(SESSION.expiresAt),
      absoluteExpiresAt: Date.parse(SESSION.absoluteExpiresAt),
      idleTimeoutSeconds: 900,
      idleWarningSeconds: 60,
      idleTimeoutEnforced: true,
      examInProgress: false,
    });
  });

  it('drops a malformed policy (no idle timer runs; the backend still enforces)', () => {
    expect(parseSessionPolicy({ ...SESSION, idleTimeoutSeconds: -1 })).toBeUndefined();
    expect(parseSessionPolicy({ ...SESSION, expiresAt: 'soon' })).toBeUndefined();
    expect(parseSessionPolicy(null)).toBeUndefined();
  });

  it('never lets the warning reach the whole timeout', () => {
    const policy = parseSessionPolicy({
      ...SESSION,
      idleTimeoutSeconds: 30,
      idleWarningSeconds: 60,
    });
    expect(policy?.idleWarningSeconds).toBe(29);
  });

  it('attaches the policy to the session user, with no token anywhere', () => {
    const user = parseSessionUser({
      data: {
        user: { id: 'u1', displayName: 'Pat', roles: ['PORTAL_ADMIN'], permissions: [] },
        dashboard: 'PORTAL_ADMIN',
        session: SESSION,
      },
    });
    expect(user?.session?.idleTimeoutEnforced).toBe(true);
    expect(JSON.stringify(user)).not.toMatch(/token/i);
  });
});
