import { describe, expect, it } from 'vitest';

import type { Role } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { ALLOWED_ORIGIN, buildTestApp, type InjectResponse } from '../helpers/test-app.js';

/**
 * Who may call the student endpoints R8, R9, R18 and the notification centre. No database is
 * needed: the guards and body/query schemas reject before any query runs. Data scoping is
 * covered by student-portal.test.ts (PostgreSQL).
 */
function principalFor(role: Role): Principal {
  return {
    userId: '00000000-0000-4000-8000-000000000001',
    sessionId: '00000000-0000-4000-8000-000000000002',
    roles: [role],
    permissions: permissionsForRole(role),
    tenant: role === 'STUDENT' ? null : { organizationId: '00000000-0000-4000-8000-000000000003' },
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

const ID = '00000000-0000-4000-8000-000000000009';
const ENDPOINTS: [method: string, url: string, body: unknown][] = [
  ['GET', '/api/v1/student/dashboard', undefined],
  ['GET', '/api/v1/student/profile', undefined],
  ['GET', '/api/v1/student/profile/photo', undefined],
  ['PUT', '/api/v1/student/profile', { address: '1 Road' }],
  ['GET', '/api/v1/student/notifications', undefined],
  ['GET', '/api/v1/student/notifications/unread-count', undefined],
  ['PUT', `/api/v1/student/notifications/${ID}/read`, undefined],
  ['PUT', '/api/v1/student/notifications/read-all', undefined],
];

describe('student endpoints: authentication and role', () => {
  it.each(ENDPOINTS)('%s %s rejects an anonymous caller with 401', async (method, url, body) => {
    const response = await call(null, method, url, body);
    expect(response.statusCode).toBe(401);
    expect(error(response).code).toBe('UNAUTHENTICATED');
  });

  it.each(['SCHOOL_ADMIN', 'PORTAL_ADMIN', 'ORGANIZATION_ADMIN'] as const)(
    'rejects %s with 403 on every student endpoint',
    async (role) => {
      for (const [method, url, body] of ENDPOINTS) {
        const response = await call(role, method, url, body);
        expect(response.statusCode, `${method} ${url}`).toBe(403);
      }
    },
  );

  it('does not expose by-id student routes (the student is always the session)', async () => {
    expect((await call('STUDENT', 'GET', `/api/v1/student/dashboard/${ID}`)).statusCode).toBe(404);
    expect((await call('STUDENT', 'GET', `/api/v1/student/profile/${ID}`)).statusCode).toBe(404);
  });
});

describe('R9 PUT /student/profile: request validation', () => {
  it.each(['name', 'dateOfBirth', 'grade', 'school', 'studentId'])(
    'rejects a locked or foreign-id field (%s) with a field error',
    async (key) => {
      const response = await call('STUDENT', 'PUT', '/api/v1/student/profile', {
        address: '1 Road',
        [key]: 'changed',
      });
      expect(response.statusCode).toBe(400);
      expect(error(response).details?.some((d) => d.field.endsWith(key))).toBe(true);
    },
  );
  it('rejects an empty update and an unsupported photo type', async () => {
    expect((await call('STUDENT', 'PUT', '/api/v1/student/profile', {})).statusCode).toBe(400);
    const gif = await call('STUDENT', 'PUT', '/api/v1/student/profile', {
      photo: { contentType: 'image/gif', data: 'AAAA' },
    });
    expect(gif.statusCode).toBe(400);
  });
});

describe('notification list query validation', () => {
  it.each(['?category=NOPE', '?page=0', '?limit=1000', '?unreadOnly=maybe', '?page=abc'])(
    'rejects %s',
    async (query) => {
      const response = await call('STUDENT', 'GET', `/api/v1/student/notifications${query}`);
      expect(response.statusCode).toBe(400);
    },
  );
  it('rejects a malformed notification id', async () => {
    const response = await call('STUDENT', 'PUT', '/api/v1/student/notifications/not-a-uuid/read');
    expect(response.statusCode).toBe(400);
  });
});
