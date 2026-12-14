import { describe, expect, it } from 'vitest';

import type { Role } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { ALLOWED_ORIGIN, buildTestApp, type InjectResponse } from '../helpers/test-app.js';

/**
 * Leaderboard (docs/leaderboard-api.md) at the HTTP edge, without a database: the guards and
 * schemas reject before any query runs.
 */
function principalFor(role: Role): Principal {
  return {
    userId: '00000000-0000-4000-8000-000000000001',
    sessionId: '00000000-0000-4000-8000-000000000002',
    roles: [role],
    permissions: permissionsForRole(role),
    tenant: { organizationId: '00000000-0000-4000-8000-000000000003' },
    expiresAt: new Date(Date.now() + 3_600_000),
  };
}

async function call(role: Role | null, method: string, url: string, payload?: unknown) {
  const { app } = await buildTestApp({
    sessionResolver: {
      resolve: (request: RequestLike) =>
        Promise.resolve(role && request.cookies['oes_session'] ? principalFor(role) : null),
    },
  });
  try {
    return await app.inject({
      method,
      url,
      headers: { origin: ALLOWED_ORIGIN },
      ...(payload !== undefined ? { payload } : {}),
      ...(role ? { cookies: { oes_session: 'token' } } : {}),
    });
  } finally {
    await app.close();
  }
}

const error = (response: InjectResponse) =>
  response.json<{ error: { code: string; details?: { field: string }[] } }>().error;

const EXAM = '00000000-0000-4000-8000-000000000009';
const RULES = {
  ruleVersion: 0,
  rules: [
    { field: 'TOTAL_SCORE', direction: 'DESC', priority: 1 },
    { field: 'TIME_TAKEN', direction: 'ASC', priority: 2 },
  ],
};

const STUDENT_ROUTES = ['/api/v1/student/leaderboard', '/api/v1/student/leaderboard/options'];
const ADMIN_ROUTES: [string, string, unknown][] = [
  ['GET', `/api/v1/admin/exams/${EXAM}/leaderboard/rules`, undefined],
  ['GET', `/api/v1/admin/exams/${EXAM}/leaderboard/status`, undefined],
  ['PUT', `/api/v1/admin/exams/${EXAM}/leaderboard/rules`, RULES],
  ['POST', `/api/v1/admin/exams/${EXAM}/leaderboard/calculate`, undefined],
  ['POST', `/api/v1/admin/exams/${EXAM}/leaderboard/publish`, { rankingVersion: 1, confirm: true }],
];

describe('leaderboard: authentication and roles', () => {
  it.each(STUDENT_ROUTES)('GET %s needs a session and the student role', async (url) => {
    expect((await call(null, 'GET', url)).statusCode).toBe(401);
    for (const role of ['SCHOOL_ADMIN', 'PORTAL_ADMIN', 'ORGANIZATION_ADMIN'] as const) {
      expect((await call(role, 'GET', url)).statusCode).toBe(403);
    }
  });

  it.each(ADMIN_ROUTES)(
    '%s %s is for Organization and Portal Admins',
    async (method, url, body) => {
      expect((await call(null, method, url, body)).statusCode).toBe(401);
      expect((await call('STUDENT', method, url, body)).statusCode).toBe(403);
      expect((await call('SCHOOL_ADMIN', method, url, body)).statusCode).toBe(403);
    },
  );
});

describe('leaderboard: request validation', () => {
  it.each([
    'scope=GLOBAL',
    'pageSize=101',
    'limit=500',
    'page=0',
    'examCycleId=2026',
    'level=level%201',
    'schoolId=not-a-uuid',
  ])('rejects %s', async (query) => {
    const response = await call('STUDENT', 'GET', `/api/v1/student/leaderboard?${query}`);
    expect(response.statusCode).toBe(400);
    expect(error(response).code).toBe('VALIDATION_FAILED');
  });

  it('rejects a malformed exam id', async () => {
    const response = await call(
      'PORTAL_ADMIN',
      'GET',
      '/api/v1/admin/exams/nope/leaderboard/status',
    );
    expect(response.statusCode).toBe(400);
  });

  it('publishes only with an explicit confirmation and a version', async () => {
    const url = `/api/v1/admin/exams/${EXAM}/leaderboard/publish`;
    for (const body of [
      { rankingVersion: 1 },
      { confirm: true },
      { rankingVersion: 0, confirm: true },
    ]) {
      const response = await call('ORGANIZATION_ADMIN', 'POST', url, body);
      expect(response.statusCode).toBe(400);
    }
  });

  it('refuses unknown rule fields, directions and extra properties', async () => {
    const url = `/api/v1/admin/exams/${EXAM}/leaderboard/rules`;
    for (const body of [
      { ...RULES, rules: [{ field: 'AGE', direction: 'ASC', priority: 1 }] },
      { ...RULES, rules: [{ field: 'TOTAL_SCORE', direction: 'UP', priority: 1 }] },
      { ...RULES, organizationId: EXAM },
      { ...RULES, rules: [] },
    ]) {
      const response = await call('ORGANIZATION_ADMIN', 'PUT', url, body);
      expect(response.statusCode).toBe(400);
    }
  });

  it('refuses duplicate priorities before touching the database', async () => {
    const response = await call(
      'ORGANIZATION_ADMIN',
      'PUT',
      `/api/v1/admin/exams/${EXAM}/leaderboard/rules`,
      {
        ruleVersion: 0,
        rules: [
          { field: 'TOTAL_SCORE', direction: 'DESC', priority: 1 },
          { field: 'TIME_TAKEN', direction: 'ASC', priority: 1 },
        ],
      },
    );
    expect(response.statusCode).toBe(400);
    expect(error(response).details?.map((detail) => detail.field)).toContain(
      'body.rules.1.priority',
    );
  });
});
