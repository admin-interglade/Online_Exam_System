import { describe, expect, it } from 'vitest';

import type { Role } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { ALLOWED_ORIGIN, buildTestApp, type InjectResponse } from '../helpers/test-app.js';

/**
 * Who may call the "My Exams" endpoints, and what the query accepts. No database is needed: the
 * guards and schemas reject before any query runs. Data scoping is covered by my-exams.test.ts
 * (PostgreSQL).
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
const ENDPOINTS: [method: string, url: string][] = [
  ['GET', '/api/v1/student/exams/my-exams'],
  ['GET', `/api/v1/student/exams/${ID}/calendar`],
];

describe('my exams: authentication and role', () => {
  it.each(ENDPOINTS)('%s %s rejects an anonymous caller with 401', async (method, url) => {
    const response = await call(null, method, url);
    expect(response.statusCode).toBe(401);
    expect(error(response).code).toBe('UNAUTHENTICATED');
  });

  it.each(['SCHOOL_ADMIN', 'PORTAL_ADMIN', 'ORGANIZATION_ADMIN'] as const)(
    'rejects %s with 403',
    async (role) => {
      for (const [method, url] of ENDPOINTS) {
        expect((await call(role, method, url)).statusCode, `${method} ${url}`).toBe(403);
      }
    },
  );
});

describe('my exams: request validation', () => {
  it.each([
    'tab=all',
    'page=0',
    'limit=21',
    'limit=abc',
    'examCycle=2026',
    'level=LEVEL%201%3B',
    `q=${'x'.repeat(101)}`,
  ])('rejects ?%s with 400', async (query) => {
    const response = await call('STUDENT', 'GET', `/api/v1/student/exams/my-exams?${query}`);
    expect(response.statusCode).toBe(400);
    expect(error(response).code).toBe('VALIDATION_FAILED');
  });

  it('rejects a calendar request for a malformed exam id with 400', async () => {
    const response = await call('STUDENT', 'GET', '/api/v1/student/exams/not-a-uuid/calendar');
    expect(response.statusCode).toBe(400);
  });

  it('refuses a malformed clientRequestId on start before anything runs', async () => {
    const response = await call('STUDENT', 'POST', `/api/v1/student/exams/${ID}/start`, {
      consentConfirmed: true,
      clientRequestId: 'not-a-uuid',
    });
    expect(response.statusCode).toBe(400);
  });
});
