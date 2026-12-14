import { randomUUID } from 'node:crypto';

/**
 * File-upload security standard (OWASP File Upload Cheat Sheet). Modules that accept files:
 *
 * 1. Allowlist types per use case. Verify the file's magic bytes (`detectFileType`), never
 *    trust the extension or the client's Content-Type alone.
 * 2. Enforce size limits at the parser (stream limit), not after buffering.
 * 3. Store objects under a generated key (`generateStorageKey`). Never use the user's
 *    filename as a path. Keep the sanitized display name in the database only.
 * 4. Store uploads outside the web root, in object storage, private by default. Serve them
 *    via short-lived signed URLs with `Content-Disposition: attachment`.
 * 5. Scan for malware before the file is marked available (integration: future AV provider).
 * 6. Record uploader, tenant, checksum (SHA-256) and size for audit.
 */

export type DetectedFileType =
  'pdf' | 'png' | 'jpeg' | 'gif' | 'webp' | 'zip' | 'docx' | 'xlsx' | 'pptx' | 'mp4' | 'webm';

export const UPLOAD_LIMITS = {
  /** Default per-file ceiling. Modules may set lower limits, never higher without review. */
  maxFileBytes: 10 * 1024 * 1024,
  maxFilesPerRequest: 5,
  maxDisplayNameLength: 200,
} as const;

export const MIME_BY_TYPE: Readonly<Record<DetectedFileType, string>> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

const startsWith = (buffer: Uint8Array, signature: readonly number[], offset = 0) =>
  signature.every((byte, index) => buffer[offset + index] === byte);

/** Identifies a file by its leading bytes. Returns `null` for anything unrecognised. */
export function detectFileType(head: Uint8Array): DetectedFileType | null {
  if (startsWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf';
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(head, [0x47, 0x49, 0x46, 0x38])) return 'gif';
  if (startsWith(head, [0x52, 0x49, 0x46, 0x46]) && startsWith(head, [0x57, 0x45, 0x42, 0x50], 8)) {
    return 'webp';
  }
  if (startsWith(head, [0x50, 0x4b, 0x03, 0x04])) return 'zip';
  // MP4: an "ftyp" box at offset 4. WebM / Matroska: the EBML header.
  if (startsWith(head, [0x66, 0x74, 0x79, 0x70], 4)) return 'mp4';
  if (startsWith(head, [0x1a, 0x45, 0xdf, 0xa3])) return 'webm';
  return null;
}

/**
 * Tells an Office Open XML file from a plain ZIP by the part names stored in the archive
 * (`word/`, `xl/`, `ppt/` next to `[Content_Types].xml`). `bytes` is the whole file or at least
 * its first megabyte; returns `null` for a ZIP that is not an Office file.
 */
export function detectOfficeType(bytes: Uint8Array): 'docx' | 'xlsx' | 'pptx' | null {
  if (detectFileType(bytes) !== 'zip') return null;
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!buffer.includes('[Content_Types].xml')) return null;
  if (buffer.includes('word/')) return 'docx';
  if (buffer.includes('xl/')) return 'xlsx';
  if (buffer.includes('ppt/')) return 'pptx';
  return null;
}

/** Strips path components, control characters and reserved characters from a display name. */
export function sanitizeDisplayFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}<>:"|?*]/gu, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, UPLOAD_LIMITS.maxDisplayNameLength);
  return cleaned === '' ? 'file' : cleaned;
}

/** Storage key: `<tenant>/<purpose>/<uuid>.<ext>`. Contains no user-controlled text. */
export function generateStorageKey(
  organizationId: string,
  purpose: string,
  type: DetectedFileType,
) {
  if (!/^[a-z0-9-]+$/.test(purpose)) throw new Error('purpose must be kebab-case');
  return `${organizationId}/${purpose}/${randomUUID()}.${type}`;
}
