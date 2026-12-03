import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';

import { ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import {
  createCaptchaVerifier,
  MockCaptchaVerifier,
  SiteverifyCaptchaVerifier,
} from '../../src/integrations/captcha/captcha-verifier.js';
import { MOCK_CAPTCHA_PASS_TOKEN } from '../../src/integrations/index.js';
import {
  DATA_SCOPE_BY_ROLE,
  dataScopeOf,
  PERMISSION_MATRIX,
  permissionsForRole,
} from '../../src/modules/auth/index.js';
import { formatReference } from '../../src/modules/contact-requests/index.js';
import { publicExamStatus } from '../../src/modules/exams/index.js';
import { describeCategory, pickCategory } from '../../src/modules/student-categories/index.js';
import {
  effectiveValue,
  REGISTRATION_FEE_SETTING,
} from '../../src/modules/system-settings/index.js';
import { toAuditRow } from '../../src/observability/audit/database-audit-sink.js';

const silent = pino({ level: 'silent' });

describe('permission matrix', () => {
  it('uses unique, well-formed codes and only known roles', () => {
    const codes = PERMISSION_MATRIX.map((entry) => entry.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const entry of PERMISSION_MATRIX) {
      expect(entry.code).toMatch(/^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/);
      expect(entry.roles.length).toBeGreaterThan(0);
      for (const role of entry.roles) expect(Object.values(ROLES)).toContain(role);
    }
  });

  it('keeps administration away from students and payments refunds with the organization', () => {
    const student = permissionsForRole(ROLES.STUDENT);
    for (const forbidden of [
      'users:manage',
      'exams:manage',
      'audit-logs:read',
      'system-settings:read',
    ]) {
      expect(student).not.toContain(forbidden);
    }
    expect(permissionsForRole(ROLES.SCHOOL_ADMIN)).not.toContain('payments:refund');
    expect(permissionsForRole(ROLES.ORGANIZATION_ADMIN)).toContain('payments:refund');
    expect(DATA_SCOPE_BY_ROLE).toEqual({
      ORGANIZATION_ADMIN: 'organization',
      PORTAL_ADMIN: 'organization',
      SCHOOL_ADMIN: 'school',
      STUDENT: 'self',
    });
  });

  it('derives the data scope from the role and the server-side tenant only', () => {
    const base: Principal = {
      userId: 'u1',
      sessionId: 's1',
      roles: [ROLES.SCHOOL_ADMIN],
      permissions: [],
      tenant: { organizationId: 'o1', schoolId: 'sc1' },
      expiresAt: new Date(),
    };
    expect(dataScopeOf(base)).toEqual({ kind: 'school', organizationId: 'o1', schoolId: 'sc1' });
    expect(dataScopeOf({ ...base, tenant: { organizationId: 'o1' } })).toBeNull();
    expect(dataScopeOf({ ...base, roles: [ROLES.STUDENT], tenant: null })).toEqual({
      kind: 'self',
      userId: 'u1',
    });
    expect(dataScopeOf({ ...base, roles: [ROLES.PORTAL_ADMIN] })).toEqual({
      kind: 'organization',
      organizationId: 'o1',
    });
    expect(dataScopeOf({ ...base, roles: [] })).toBeNull();
  });
});

describe('public exam status', () => {
  const now = new Date('2026-12-02T10:00:00Z');
  const day = (offset: number) => new Date(now.getTime() + offset * 86_400_000);
  const exam = (overrides: Partial<Parameters<typeof publicExamStatus>[0]> = {}) => ({
    status: 'PUBLISHED',
    registration_opens_at: day(-1),
    registration_closes_at: day(5),
    starts_at: day(10),
    ends_at: day(11),
    ...overrides,
  });

  it.each([
    [{}, 'registration-open'],
    [{ registration_opens_at: null }, 'registration-open'],
    [{ registration_opens_at: day(1) }, 'upcoming'],
    [{ registration_closes_at: day(-1) }, 'registration-closed'],
    [{ status: 'CLOSED' }, 'registration-closed'],
    [{ ends_at: day(-1), starts_at: day(-2), registration_closes_at: day(-3) }, 'completed'],
    [{ status: 'DRAFT' }, null],
    [{ status: 'ARCHIVED' }, null],
    [{ starts_at: null }, null],
  ] as const)('%o → %s', (overrides, expected) => {
    expect(publicExamStatus(exam(overrides), now)).toBe(expected);
  });
});

describe('category matching', () => {
  it('picks the single lowest priority and never guesses a tie', () => {
    expect(pickCategory([])).toEqual({ kind: 'none' });
    expect(pickCategory([{ id: 'a', priority: 100 }])).toEqual({
      kind: 'matched',
      category: { id: 'a', priority: 100 },
    });
    expect(
      pickCategory([
        { id: 'a', priority: 100 },
        { id: 'b', priority: 10 },
      ]),
    ).toMatchObject({
      kind: 'matched',
      category: { id: 'b' },
    });
    expect(
      pickCategory([
        { id: 'a', priority: 10 },
        { id: 'b', priority: 10 },
      ]),
    ).toEqual({
      kind: 'ambiguous',
    });
  });

  it('describes who a category applies to', () => {
    expect(describeCategory({ min_age: 9, max_age: 14, min_grade: 5, max_grade: 7 })).toBe(
      'Grades 5–7, ages 9–14',
    );
    expect(describeCategory({ min_age: 10, max_age: 10, min_grade: 5, max_grade: 5 })).toBe(
      'Grade 5, ages 10',
    );
  });
});

describe('system settings', () => {
  it('resolves school over organization over GLOBAL', () => {
    expect(effectiveValue([])).toEqual({ found: false });
    expect(
      effectiveValue([
        { scope: 'GLOBAL', value: 1 },
        { scope: 'SCHOOL', value: 3 },
        { scope: 'ORGANIZATION', value: 2 },
      ]),
    ).toEqual({ found: true, scope: 'SCHOOL', value: 3 });
    expect(effectiveValue([{ scope: 'GLOBAL', value: null }])).toEqual({
      found: true,
      scope: 'GLOBAL',
      value: null,
    });
  });

  it('accepts only a valid, non-negative registration fee', () => {
    const { schema } = REGISTRATION_FEE_SETTING;
    expect(schema.safeParse({ amount: 499.99, currency: 'INR' }).success).toBe(true);
    expect(schema.safeParse({ amount: 0, currency: 'INR' }).success).toBe(true);
    for (const value of [
      { amount: -1, currency: 'INR' },
      { amount: 10.001, currency: 'INR' },
      { amount: Number.NaN, currency: 'INR' },
      { amount: '499', currency: 'INR' },
      { amount: 499, currency: 'inr' },
      { amount: 499, currency: 'INR', internal: true },
    ]) {
      expect(schema.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
  });
});

describe('enquiry references', () => {
  it('formats the date and pads the daily counter', () => {
    expect(formatReference('2026-10-29', 1)).toBe('ENQ-20261029-0001');
    expect(formatReference('2026-10-29', 12_345)).toBe('ENQ-20261029-12345');
  });
});

describe('CAPTCHA verification', () => {
  it('accepts only the documented token in mock mode', async () => {
    const mock = new MockCaptchaVerifier();
    expect(await mock.verify({ token: MOCK_CAPTCHA_PASS_TOKEN })).toBe(true);
    expect(await mock.verify({ token: 'anything-else' })).toBe(false);
  });

  it('posts the secret and token as a form to siteverify, once, and reads `success`', async () => {
    const fetchImpl = vi.fn((_url: string | URL | Request, _init?: RequestInit) =>
      Promise.resolve(
        new Response(JSON.stringify({ success: true, hostname: 'x' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const verifier = new SiteverifyCaptchaVerifier({
      provider: 'turnstile',
      secretKey: 'secret-1',
      timeoutMs: 1000,
      logger: silent,
      fetchImpl: fetchImpl,
    });
    expect(await verifier.verify({ token: 'tok', remoteIp: '203.0.113.9' })).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [target, init] = fetchImpl.mock.calls[0] ?? [];
    expect((target as URL).href).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(new Headers(init?.headers).get('content-type')).toBe(
      'application/x-www-form-urlencoded',
    );
    expect(Object.fromEntries(new URLSearchParams(init?.body as string))).toEqual({
      secret: 'secret-1',
      response: 'tok',
      remoteip: '203.0.113.9',
    });
  });

  it('refuses a real provider without a secret', () => {
    expect(() =>
      createCaptchaVerifier({
        provider: 'hcaptcha',
        secretKey: null,
        timeoutMs: 1000,
        logger: silent,
      }),
    ).toThrow(/not_configured/);
  });
});

describe('database audit sink', () => {
  it('maps an event to a row and bounds every free-text column', () => {
    const row = toAuditRow({
      id: '018f0000-0000-7000-8000-000000000001',
      occurredAt: '2026-12-02T10:00:00.000Z',
      action: 'system-settings.setting.updated',
      outcome: 'success',
      actor: {
        type: 'user',
        id: 'u1',
        sessionId: 's1',
        ip: '203.0.113.9',
        userAgent: 'x'.repeat(900),
      },
      tenant: { organizationId: 'o1', schoolId: null },
      resource: { type: 'system-setting', id: 'r1' },
      correlationId: 'c1',
      metadata: { key: 'a.b' },
      integrity: { hash: 'h'.repeat(64), previousHash: null },
    });
    expect(row).toMatchObject({
      action: 'system-settings.setting.updated',
      actor_id: 'u1',
      organization_id: 'o1',
      school_id: null,
      metadata: '{"key":"a.b"}',
    });
    expect(row.user_agent).toHaveLength(512);
    expect(row.occurred_at).toBeInstanceOf(Date);
  });
});
