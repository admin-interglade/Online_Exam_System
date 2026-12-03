import { describe, expect, it } from 'vitest';

import { isInAppLink } from '../../src/modules/student-notifications/student-notifications.rules.js';
import {
  classifyRequestKey,
  inspectPhoto,
  PHOTO_LIMITS,
} from '../../src/modules/student-profile/student-profile.rules.js';
import { updateStudentProfileBodySchema } from '../../src/modules/student-profile/student-profile.schemas.js';

const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function encode(head: number[], total = 400): string {
  const bytes = Buffer.alloc(total, 7);
  Buffer.from(head).copy(bytes);
  return bytes.toString('base64');
}

describe('inspectPhoto', () => {
  it('accepts a JPEG whose bytes and declared type agree', () => {
    expect(inspectPhoto(encode(JPEG), 'image/jpeg')).toMatchObject({ ok: true, type: 'jpeg' });
  });
  it('decides the type from the bytes: a PNG declared as JPEG is a mismatch', () => {
    expect(inspectPhoto(encode(PNG), 'image/jpeg')).toEqual({ ok: false, problem: 'MISMATCH' });
  });
  it('refuses non-photos (a PDF, GIF or ZIP renamed to an image)', () => {
    for (const head of [
      [0x25, 0x50, 0x44, 0x46, 0x2d],
      [0x47, 0x49, 0x46, 0x38],
      [0x50, 0x4b, 3, 4],
    ]) {
      expect(inspectPhoto(encode(head), 'image/png')).toEqual({
        ok: false,
        problem: 'UNSUPPORTED_TYPE',
      });
    }
  });
  it('enforces the size ceiling and floor', () => {
    expect(inspectPhoto(encode(JPEG, PHOTO_LIMITS.maxBytes + 100), 'image/jpeg')).toEqual({
      ok: false,
      problem: 'TOO_LARGE',
    });
    expect(inspectPhoto(encode(JPEG, 20), 'image/jpeg')).toEqual({
      ok: false,
      problem: 'TOO_SMALL',
    });
  });
  it('refuses text that is not base64, including data: URLs', () => {
    expect(inspectPhoto('data:image/jpeg;base64,AAAA', 'image/jpeg')).toEqual({
      ok: false,
      problem: 'NOT_BASE64',
    });
  });
});

describe('classifyRequestKey', () => {
  it.each(['email', 'mobile', 'parentGuardianName', 'address', 'photo'])('accepts %s', (key) => {
    expect(classifyRequestKey(key)).toBe('accepted');
  });
  it.each(['name', 'dateOfBirth', 'grade', 'school', 'schoolId', 'studentId'])(
    'reports %s as locked',
    (key) => {
      expect(classifyRequestKey(key)).toBe('locked');
    },
  );
  it('reports anything else as unknown', () => {
    expect(classifyRequestKey('isAdmin')).toBe('unknown');
  });
});

describe('updateStudentProfileBodySchema', () => {
  const issues = (value: unknown) => {
    const result = updateStudentProfileBodySchema.safeParse(value);
    return result.success
      ? []
      : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  };

  it('accepts a partial update and normalises the mobile number', () => {
    const parsed = updateStudentProfileBodySchema.parse({
      address: '  12 Park Road ',
      mobile: '+91 98765-43210',
    });
    expect(parsed.address).toBe('12 Park Road');
    expect(parsed.mobile).toBe('+919876543210');
  });
  it.each(['name', 'dateOfBirth', 'grade', 'school'])('rejects locked field %s', (key) => {
    expect(issues({ address: 'x', [key]: 'changed' }).join()).toContain(
      `${key}: This field is locked`,
    );
  });
  it('rejects unknown fields and an empty update', () => {
    expect(issues({ address: 'x', isAdmin: true }).join()).toContain('isAdmin');
    expect(issues({})).toEqual([': Send at least one field to update.']);
  });
  it('rejects a malformed email, mobile and photo type', () => {
    expect(issues({ email: 'nope' }).length).toBeGreaterThan(0);
    expect(issues({ mobile: '12ab' }).length).toBeGreaterThan(0);
    expect(issues({ photo: { contentType: 'image/gif', data: 'AAAA' } }).length).toBeGreaterThan(0);
  });
});

describe('isInAppLink', () => {
  it.each(['/app/student', '/app/exams/123', '/'])('accepts %s', (link) => {
    expect(isInAppLink(link)).toBe(true);
  });
  it.each([
    'https://evil.example',
    '//evil.example',
    '/\\evil',
    'javascript:alert(1)',
    'app/x',
    '',
    '/a\nb',
  ])('refuses %j', (link) => {
    expect(isInAppLink(link)).toBe(false);
  });
});
