import { describe, expect, it } from 'vitest';

import { ROLES } from '../../src/common/constants/roles.js';
import { ScryptPasswordHasher } from '../../src/common/security/password.js';
import { meetsRequirement, type Principal } from '../../src/common/security/principal.js';
import { maskEmail, maskPhone, redactSensitive } from '../../src/common/security/redaction.js';
import { assertWithinTenant, isWithinTenant } from '../../src/common/security/tenant.js';
import { generateOpaqueToken, hashToken, safeEqual } from '../../src/common/security/tokens.js';
import {
  detectFileType,
  generateStorageKey,
  sanitizeDisplayFileName,
} from '../../src/common/security/upload-policy.js';

const principal: Principal = {
  userId: 'u-1',
  sessionId: 's-1',
  roles: [ROLES.SCHOOL_ADMIN],
  permissions: ['things:read'],
  tenant: { organizationId: 'org-1', schoolId: 'school-1' },
  expiresAt: new Date(Date.now() + 60_000),
};

describe('access requirements', () => {
  it('requires any listed role and all listed permissions', () => {
    expect(meetsRequirement(principal, {})).toBe(true);
    expect(meetsRequirement(principal, { anyRole: [ROLES.STUDENT, ROLES.SCHOOL_ADMIN] })).toBe(
      true,
    );
    expect(meetsRequirement(principal, { anyRole: [ROLES.ORGANIZATION_ADMIN] })).toBe(false);
    expect(meetsRequirement(principal, { allPermissions: ['things:read'] })).toBe(true);
    expect(meetsRequirement(principal, { allPermissions: ['things:read', 'things:delete'] })).toBe(
      false,
    );
  });
});

describe('tenant isolation', () => {
  it('confines school-scoped actors to their school', () => {
    const actor = { organizationId: 'org-1', schoolId: 'school-1' };
    expect(isWithinTenant(actor, { organizationId: 'org-1', schoolId: 'school-1' })).toBe(true);
    expect(isWithinTenant(actor, { organizationId: 'org-1', schoolId: 'school-2' })).toBe(false);
    expect(isWithinTenant(actor, { organizationId: 'org-2', schoolId: 'school-1' })).toBe(false);
  });

  it('lets organization-level actors reach every school in their organization only', () => {
    const actor = { organizationId: 'org-1' };
    expect(isWithinTenant(actor, { organizationId: 'org-1', schoolId: 'school-9' })).toBe(true);
    expect(isWithinTenant(actor, { organizationId: 'org-2' })).toBe(false);
  });

  it('reports cross-tenant access as NOT_FOUND to avoid existence leaks', () => {
    expect(() => {
      assertWithinTenant({ organizationId: 'org-1' }, { organizationId: 'org-2' }, 'exam');
    }).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }) as Error);
  });
});

describe('password hashing', () => {
  // Low cost keeps the suite fast. Production uses the default (ln=17).
  const hasher = new ScryptPasswordHasher({ logN: 10 });

  it('verifies the right password and rejects the wrong one', async () => {
    const encoded = await hasher.hash('correct horse battery staple');
    expect(encoded).toMatch(/^\$scrypt\$ln=10,r=8,p=1\$/);
    expect(await hasher.verify('correct horse battery staple', encoded)).toBe(true);
    expect(await hasher.verify('Correct horse battery staple', encoded)).toBe(false);
    expect(await hasher.verify('anything', 'not-a-hash')).toBe(false);
  });

  it('salts every hash and flags weaker parameters for rehash', async () => {
    const first = await hasher.hash('same password');
    const second = await hasher.hash('same password');
    expect(first).not.toBe(second);
    expect(new ScryptPasswordHasher().needsRehash(first)).toBe(true);
    expect(hasher.needsRehash(first)).toBe(false);
  });

  it('uses OWASP minimum parameters by default', async () => {
    const encoded = await new ScryptPasswordHasher().hash('default cost check');
    expect(encoded).toMatch(/^\$scrypt\$ln=17,r=8,p=1\$/);
  });
});

describe('tokens', () => {
  it('generates 256-bit URL-safe tokens and stable hashes', () => {
    const token = generateOpaqueToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).not.toBe(token);
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('redaction', () => {
  it('redacts sensitive keys recursively', () => {
    expect(
      redactSensitive({
        name: 'x',
        password: 'p',
        nested: { apiKey: 'k', ok: 1 },
        list: [{ token: 't' }],
      }),
    ).toEqual({
      name: 'x',
      password: '[REDACTED]',
      nested: { apiKey: '[REDACTED]', ok: 1 },
      list: [{ token: '[REDACTED]' }],
    });
  });

  it('masks emails and phone numbers', () => {
    expect(maskEmail('jane.doe@school.org')).toBe('j***@school.org');
    expect(maskPhone('+91 98765 43210')).toBe('********3210');
  });
});

describe('upload policy', () => {
  it('detects types by magic bytes, not names', () => {
    expect(detectFileType(Buffer.from('%PDF-1.7\n'))).toBe('pdf');
    expect(detectFileType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      'png',
    );
    expect(detectFileType(Buffer.from('<script>alert(1)</script>'))).toBeNull();
  });

  it('sanitizes display names and never uses them in storage keys', () => {
    expect(sanitizeDisplayFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeDisplayFileName('..\\..\\a<b>.pdf')).toBe('ab.pdf');
    expect(sanitizeDisplayFileName('...')).toBe('file');
    expect(generateStorageKey('org-1', 'answer-sheets', 'pdf')).toMatch(
      /^org-1\/answer-sheets\/[0-9a-f-]{36}\.pdf$/,
    );
  });
});
