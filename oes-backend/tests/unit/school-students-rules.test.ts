import { describe, expect, it } from 'vitest';

import { checkStudentFields } from '../../src/modules/school-students/school-student-registrar.js';
import {
  activationStatus,
  initialConsentStatus,
  schoolStudentStatus,
} from '../../src/modules/school-students/school-students.rules.js';
import { registrationMessage } from '../../src/modules/school-students/school-students.service.js';

const TODAY = '2026-12-04';
const valid = {
  name: 'Rahul Sharma',
  dateOfBirth: '2011-05-15',
  grade: 10,
  gender: 'MALE',
  parentGuardianName: 'Parent Name',
  email: 'Rahul@Example.com',
  mobile: '+91 98765-43210',
  address: 'Pune, Maharashtra',
};

describe('school student field rules (shared by single and bulk registration)', () => {
  it('accepts the self-registration fields and normalizes email and mobile', () => {
    const checked = checkStudentFields(valid, TODAY);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.age).toBe(15);
    expect(checked.fields.email).toBe('rahul@example.com');
    expect(checked.fields.mobile).toBe('+919876543210');
    expect(checked.fields.guardianEmail).toBeNull();
  });

  it('reports every field problem with a code, once per field', () => {
    const checked = checkStudentFields(
      {
        ...valid,
        name: ' ',
        grade: 15,
        gender: 'UNKNOWN',
        email: 'x',
        mobile: '12',
        schoolId: 'a',
      },
      TODAY,
    );
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(checked.issues.map((issue) => [issue.field, issue.code])).toEqual([
      ['name', 'MISSING_FIELD'],
      ['grade', 'INVALID_GRADE'],
      ['gender', 'INVALID_GENDER'],
      ['email', 'INVALID_EMAIL'],
      ['mobile', 'INVALID_MOBILE'],
    ]);
  });

  it('checks the date of birth like self-registration', () => {
    const issue = (dateOfBirth: unknown) => {
      const checked = checkStudentFields({ ...valid, dateOfBirth }, TODAY);
      return checked.ok ? null : checked.issues[0]?.code;
    };
    expect(issue('2026-13-01')).toBe('INVALID_DOB');
    expect(issue(undefined)).toBe('MISSING_FIELD');
    expect(issue('2027-01-01')).toBe('INVALID_DOB');
    expect(issue('2024-01-01')).toBe('AGE_OUT_OF_RANGE');
    expect(issue('1990-01-01')).toBe('AGE_OUT_OF_RANGE');
  });

  it('flags long values', () => {
    const checked = checkStudentFields({ ...valid, address: 'x'.repeat(501) }, TODAY);
    expect(checked.ok ? null : checked.issues[0]).toMatchObject({
      field: 'address',
      code: 'TOO_LONG',
    });
  });
});

describe('consent, activation and status rules', () => {
  it('needs guardian consent below 18', () => {
    expect(initialConsentStatus(17)).toBe('PENDING');
    expect(initialConsentStatus(18)).toBe('NOT_REQUIRED');
  });

  it('derives activation from the invitation', () => {
    const now = new Date('2026-12-04T10:00:00Z');
    expect(activationStatus(null, now)).toBe('COMPLETED');
    expect(
      activationStatus({ status: 'ACCEPTED', expiresAt: new Date('2026-12-01T00:00:00Z') }, now),
    ).toBe('COMPLETED');
    expect(
      activationStatus({ status: 'SENT', expiresAt: new Date('2026-12-05T00:00:00Z') }, now),
    ).toBe('PENDING');
    expect(activationStatus({ status: 'SENT', expiresAt: now }, now)).toBe('EXPIRED');
  });

  it('maps account states to the school view', () => {
    expect(schoolStudentStatus('ACTIVE', null)).toBe('ACTIVE');
    expect(schoolStudentStatus('PENDING_PAYMENT', null)).toBe('PENDING_PAYMENT');
    expect(schoolStudentStatus('DISABLED', null)).toBe('DEACTIVATED');
    expect(schoolStudentStatus('SUSPENDED', null)).toBe('DEACTIVATED');
    expect(schoolStudentStatus('DISABLED', 'other')).toBe('MERGED');
  });

  it('words the confirmation after what was actually sent', () => {
    expect(registrationMessage({ email: 'SENT', sms: 'SENT' })).toContain('email and SMS');
    expect(registrationMessage({ email: 'FAILED', sms: 'SENT' })).toContain('by SMS');
    expect(registrationMessage({ email: 'FAILED', sms: 'FAILED' })).toContain('Resend activation');
  });
});
