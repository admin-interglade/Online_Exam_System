import { createHash } from 'node:crypto';

import { detectFileType } from '../../common/security/upload-policy.js';

/**
 * Rules of the student profile (R8, R9). Pure functions, unit-tested without a database.
 *
 * Editable by the student through R9: email, mobile, parent/guardian name, address, photo.
 * Locked after registration (administrator only): name, date of birth, grade, school (and the
 * fields derived from them: gender, category).
 */
export const EDITABLE_FIELDS = [
  'email',
  'mobile',
  'parentGuardianName',
  'address',
  'photo',
] as const;

/** Request keys that name a locked field, so the error says "locked" instead of "unknown". */
const LOCKED_REQUEST_KEYS: ReadonlySet<string> = new Set([
  'name',
  'fullName',
  'dateOfBirth',
  'dob',
  'grade',
  'school',
  'schoolId',
  'schoolNameOther',
  'gender',
  'categoryId',
  'category',
  'studentId',
  'userId',
  'id',
  'personal',
]);

export type KeyVerdict = 'accepted' | 'locked' | 'unknown';

export function classifyRequestKey(key: string): KeyVerdict {
  if ((EDITABLE_FIELDS as readonly string[]).includes(key)) return 'accepted';
  return LOCKED_REQUEST_KEYS.has(key) ? 'locked' : 'unknown';
}

/**
 * Profile photo limits. The ceiling keeps the base64 JSON body inside the default body limit
 * (1 MiB): 512,000 bytes of image are about 683 KB encoded. Keep it equal to the frontend's
 * default `policy.photo.maxBytes` (and raise both together with `BODY_LIMIT_BYTES`).
 */
export const PHOTO_LIMITS = { maxBytes: 512_000, minBytes: 128 } as const;

export const PHOTO_MIME = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
} as const;
export const PHOTO_CONTENT_TYPES = Object.values(PHOTO_MIME);

export type PhotoProblem =
  'NOT_BASE64' | 'TOO_SMALL' | 'TOO_LARGE' | 'UNSUPPORTED_TYPE' | 'MISMATCH';

export const PHOTO_PROBLEM_MESSAGES: Readonly<Record<PhotoProblem, string>> = {
  NOT_BASE64: 'The photo could not be read. Choose the image again.',
  TOO_SMALL: 'The photo is too small to be a valid image.',
  TOO_LARGE: `The photo must be at most ${String(Math.floor(PHOTO_LIMITS.maxBytes / 1000))} KB.`,
  UNSUPPORTED_TYPE: 'Use a JPEG, PNG or WebP photo.',
  MISMATCH: 'The photo content does not match its declared type.',
};

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export type PhotoInspection =
  | {
      readonly ok: true;
      readonly type: keyof typeof PHOTO_MIME;
      readonly bytes: Buffer;
      readonly sha256: string;
    }
  | { readonly ok: false; readonly problem: PhotoProblem };

/**
 * Decodes and checks an uploaded photo. The file's own magic bytes decide its type (never the
 * client's claim); the claim only has to agree with them. A size estimate rejects large input
 * before it is decoded.
 */
export function inspectPhoto(data: string, declaredMime: string): PhotoInspection {
  const estimated = Math.floor((data.length * 3) / 4);
  if (estimated > PHOTO_LIMITS.maxBytes + 3) return { ok: false, problem: 'TOO_LARGE' };
  if (!BASE64.test(data) || data.length % 4 !== 0) return { ok: false, problem: 'NOT_BASE64' };
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > PHOTO_LIMITS.maxBytes) return { ok: false, problem: 'TOO_LARGE' };
  if (bytes.length < PHOTO_LIMITS.minBytes) return { ok: false, problem: 'TOO_SMALL' };

  const type = detectFileType(bytes);
  if (type !== 'jpeg' && type !== 'png' && type !== 'webp') {
    return { ok: false, problem: 'UNSUPPORTED_TYPE' };
  }
  if (PHOTO_MIME[type] !== declaredMime) return { ok: false, problem: 'MISMATCH' };
  return { ok: true, type, bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
}
