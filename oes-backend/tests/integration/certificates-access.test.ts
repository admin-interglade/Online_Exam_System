import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { Role } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import {
  createLinkToken,
  linkSigningKey,
} from '../../src/modules/certificates/certificates.rules.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Scorecards and certificates (docs/certificates-api.md) at the HTTP edge, without a database:
 * the guards, schemas, the signed-link check and the number check reject before any query runs.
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
const NUMBER = 'CERT-2026-0123456789';
const TEMPLATE = {
  name: 'Level 1 Qualification Certificate',
  certificateType: 'LEVEL_1_QUALIFIED',
  level: 'LEVEL_1',
  templateVersion: 1,
  status: 'ACTIVE',
  configuration: {
    title: 'Certificate of Qualification',
    achievementText: 'has qualified in {{examName}}.',
    showRank: true,
    showSchool: true,
    showQrCode: true,
  },
};

const STUDENT_ROUTES: [string, string][] = [
  ['GET', `/api/v1/student/exam-attempts/${ID}/scorecard`],
  ['GET', '/api/v1/student/certificates'],
  ['GET', `/api/v1/student/certificates/${NUMBER}/download`],
];
const ADMIN_ROUTES: [string, string, unknown][] = [
  ['GET', '/api/v1/admin/certificate-templates', undefined],
  ['POST', '/api/v1/admin/certificate-templates', TEMPLATE],
  ['PUT', `/api/v1/admin/certificate-templates/${ID}`, { ...TEMPLATE, status: undefined }],
  ['PATCH', `/api/v1/admin/certificate-templates/${ID}/status`, { status: 'INACTIVE' }],
  ['GET', '/api/v1/admin/certificates', undefined],
  ['GET', `/api/v1/admin/certificates/${NUMBER}`, undefined],
  ['POST', `/api/v1/admin/certificates/${NUMBER}/regenerate`, { reason: 'Name corrected' }],
  [
    'PATCH',
    `/api/v1/admin/certificates/${NUMBER}/status`,
    { status: 'REVOKED', reason: 'Result correction' },
  ],
];

describe('certificates: authentication and roles', () => {
  it.each(STUDENT_ROUTES)('%s %s needs a session and the student role', async (method, url) => {
    expect((await call(null, method, url)).statusCode).toBe(401);
    for (const role of ['SCHOOL_ADMIN', 'PORTAL_ADMIN', 'ORGANIZATION_ADMIN'] as const) {
      expect((await call(role, method, url)).statusCode).toBe(403);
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

describe('certificates: request validation', () => {
  it('rejects an attempt id that is not a UUID', async () => {
    const response = await call('STUDENT', 'GET', '/api/v1/student/exam-attempts/nope/scorecard');
    expect(response.statusCode).toBe(400);
  });

  it('only revokes, and only with a reason', async () => {
    const url = `/api/v1/admin/certificates/${NUMBER}/status`;
    for (const body of [{ status: 'REVOKED' }, { status: 'ISSUED', reason: 'Because' }]) {
      const response = await call('ORGANIZATION_ADMIN', 'PATCH', url, body);
      expect(response.statusCode).toBe(400);
      expect(error(response).code).toBe('VALIDATION_FAILED');
    }
  });

  it('rejects unknown template placeholders and fields', async () => {
    const url = '/api/v1/admin/certificate-templates';
    const placeholder = await call('PORTAL_ADMIN', 'POST', url, {
      ...TEMPLATE,
      configuration: { ...TEMPLATE.configuration, achievementText: 'Mobile {{mobile}}' },
    });
    expect(placeholder.statusCode).toBe(400);
    const extra = await call('PORTAL_ADMIN', 'POST', url, { ...TEMPLATE, organizationId: ID });
    expect(extra.statusCode).toBe(400);
    const version = await call('PORTAL_ADMIN', 'POST', url, { ...TEMPLATE, templateVersion: 2 });
    expect(version.statusCode).toBe(400);
  });

  it('rejects a filter value outside the allowed list', async () => {
    const response = await call(
      'ORGANIZATION_ADMIN',
      'GET',
      '/api/v1/admin/certificates?certificateType=GOLD',
    );
    expect(response.statusCode).toBe(400);
  });
});

describe('certificates: public routes', () => {
  it('answers 404 for a malformed certificate number without a session', async () => {
    for (const number of ['CERT-2026-000123', 'anything', "CERT-2026-01234567'--"]) {
      const response = await call(
        null,
        'GET',
        `/api/v1/certificates/verify/${encodeURIComponent(number)}`,
      );
      expect(response.statusCode).toBe(404);
      expect(error(response).code).toBe('CERTIFICATE_NOT_FOUND');
    }
  });

  it('refuses forged and expired download links', async () => {
    const forged = await call(null, 'GET', '/api/v1/certificates/files/abc.def-ghijklmn');
    expect(forged.statusCode).toBe(404);

    const key = linkSigningKey(testConfig().security.cookieSecret);
    const expired = createLinkToken(
      {
        kind: 'certificate',
        id: randomUUID(),
        audience: 'student',
        exp: Math.floor(Date.now() / 1000) - 1,
      },
      key,
    );
    const response = await call(null, 'GET', `/api/v1/certificates/files/${expired}`);
    expect(response.statusCode).toBe(410);
    expect(error(response).code).toBe('DOWNLOAD_LINK_EXPIRED');
  });
});
