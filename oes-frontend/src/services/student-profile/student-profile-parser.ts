import { ApiError } from '@/services/api/api-error';
import { type PhotoContentType, type StudentProfile } from '@/types/student-profile';

/*
 * Narrowing parser for R8/R9 responses (`{ data: … }`). Only whitelisted fields are copied, so a
 * password hash, token or any internal field the backend might send is dropped. Missing optional
 * values become null; missing limits fall back to safe defaults (the backend enforces the real ones).
 */

type UnknownRecord = Record<string, unknown>;

const PHOTO_TYPES: readonly PhotoContentType[] = ['image/jpeg', 'image/png', 'image/webp'];

/** Fits the backend's default 1 MB JSON body limit once base64-encoded. */
export const DEFAULT_PROFILE_POLICY: StudentProfile['policy'] = {
  photo: { maxBytes: 512_000, allowedTypes: [...PHOTO_TYPES] },
  password: { minLength: 12, maxLength: 128 },
};

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback;
}

function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function photo(value: unknown): StudentProfile['photo'] {
  if (!isRecord(value)) return null;
  const url = text(value.url);
  return url ? { url, updatedAt: text(value.updatedAt) } : null;
}

function personal(value: unknown): StudentProfile['personal'] | null {
  if (!isRecord(value)) return null;
  const name = text(value.name);
  if (!name) return null;
  const grade =
    isRecord(value.grade) && typeof value.grade.value === 'number' && text(value.grade.label)
      ? { value: value.grade.value, label: text(value.grade.label) ?? '' }
      : null;
  const school =
    isRecord(value.school) && text(value.school.name)
      ? { name: text(value.school.name) ?? '', listed: value.school.listed !== false }
      : null;
  const dob = text(value.dateOfBirth);
  return {
    name,
    dateOfBirth: dob && /^\d{4}-\d{2}-\d{2}$/.test(dob) ? dob : null,
    grade,
    gender: text(value.gender),
    school,
  };
}

function policy(value: unknown): StudentProfile['policy'] {
  if (!isRecord(value)) return DEFAULT_PROFILE_POLICY;
  const photoPolicy = isRecord(value.photo) ? value.photo : {};
  const passwordPolicy = isRecord(value.password) ? value.password : {};
  const types = Array.isArray(photoPolicy.allowedTypes)
    ? PHOTO_TYPES.filter((type) => (photoPolicy.allowedTypes as unknown[]).includes(type))
    : [];
  return {
    photo: {
      maxBytes: positiveInt(photoPolicy.maxBytes, DEFAULT_PROFILE_POLICY.photo.maxBytes),
      allowedTypes: types.length > 0 ? types : DEFAULT_PROFILE_POLICY.photo.allowedTypes,
    },
    password: {
      minLength: positiveInt(passwordPolicy.minLength, DEFAULT_PROFILE_POLICY.password.minLength),
      maxLength: positiveInt(passwordPolicy.maxLength, DEFAULT_PROFILE_POLICY.password.maxLength),
    },
  };
}

export function parseStudentProfile(payload: unknown): StudentProfile {
  const data = isRecord(payload) && isRecord(payload.data) ? payload.data : null;
  const id = data ? text(data.id) : null;
  const details = data ? personal(data.personal) : null;
  const contact = data && isRecord(data.contact) ? data.contact : null;
  if (!data || !id || !details || !contact) {
    throw new ApiError('unknown', { cause: 'Unexpected student profile response shape' });
  }
  return {
    id,
    photo: photo(data.photo),
    personal: details,
    contact: {
      email: text(contact.email) ?? '',
      mobile: text(contact.mobile) ?? '',
      emailVerified: bool(contact.emailVerified),
      mobileVerified: bool(contact.mobileVerified),
      parentGuardianName: text(contact.parentGuardianName),
    },
    address: text(data.address),
    policy: policy(data.policy),
  };
}

export function parseChangePasswordResult(payload: unknown): {
  otherSessionsRevoked: number;
  signInRequired: boolean;
} {
  const data = isRecord(payload) && isRecord(payload.data) ? payload.data : {};
  const revoked = data.otherSessionsRevoked;
  return {
    otherSessionsRevoked: typeof revoked === 'number' && revoked >= 0 ? revoked : 0,
    // Anything but an explicit CONTINUE means this session ended too (ADR 0007).
    signInRequired: data.nextStep !== 'CONTINUE',
  };
}
