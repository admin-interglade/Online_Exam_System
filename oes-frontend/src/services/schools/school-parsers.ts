import { ApiError } from '@/services/api/api-error';
import {
  type CreateSchoolAdminResult,
  type DeactivateSchoolResult,
  type Invitation,
  type InvitationStatus,
  type LogoContentType,
  type School,
  type SchoolAdmin,
  type SchoolCodeAvailability,
  type SchoolLogo,
  type SchoolOptions,
  type SchoolPage,
  type SchoolStatus,
  type UploadedLogo,
} from '@/types/schools';

/*
 * Narrowing parsers for the school management API (`{ data }` envelope). A required field that is
 * missing or malformed is an error, never a guess: the page shows its error state instead of
 * wrong data (for example, a status it cannot read is never shown as "Active").
 */

type UnknownRecord = Record<string, unknown>;

class ShapeError extends Error {}

const STATUSES: readonly SchoolStatus[] = ['ACTIVE', 'DEACTIVATED'];
const LOGO_TYPES: readonly LogoContentType[] = ['image/png', 'image/jpeg', 'image/webp'];
const INVITATION_STATUSES: readonly InvitationStatus[] = [
  'PENDING',
  'SENT',
  'FAILED',
  'EXPIRED',
  'ACCEPTED',
];

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown): UnknownRecord {
  if (!isRecord(value)) throw new ShapeError();
  return value;
}

function text(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') throw new ShapeError();
  return value;
}

function nullableText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new ShapeError();
  return value;
}

function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new ShapeError();
  return value;
}

function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new ShapeError();
  return value;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new ShapeError();
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) throw new ShapeError();
  return value as T;
}

function parse<T>(payload: unknown, what: string, read: (data: unknown) => T): T {
  try {
    return read(record(payload).data);
  } catch (error) {
    if (error instanceof ShapeError) {
      throw new ApiError('unknown', { cause: `Unexpected ${what} response shape` });
    }
    throw error;
  }
}

function logo(value: unknown): SchoolLogo | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return {
    id: text(raw.id),
    contentType: oneOf(raw.contentType, LOGO_TYPES),
    sizeBytes: count(raw.sizeBytes),
  };
}

function school(value: unknown): School {
  const raw = record(value);
  return {
    id: text(raw.id),
    code: text(raw.code),
    name: text(raw.name),
    board: nullableText(raw.board),
    address: nullableText(raw.address),
    city: nullableText(raw.city),
    state: nullableText(raw.state),
    contactPerson: nullableText(raw.contactPerson),
    email: nullableText(raw.email),
    phone: nullableText(raw.phone),
    logo: logo(raw.logo),
    grades: list(raw.grades).map(count),
    status: oneOf(raw.status, STATUSES),
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
  };
}

/** Reads an invitation object (shared with the School Admin parsers). */
export function readInvitation(value: unknown): Invitation | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return {
    status: oneOf(raw.status, INVITATION_STATUSES),
    expiresAt: text(raw.expiresAt),
    sendCount: count(raw.sendCount),
    lastSentAt: nullableText(raw.lastSentAt),
    lastFailureAt: nullableText(raw.lastFailureAt),
    acceptedAt: nullableText(raw.acceptedAt),
    canResend: bool(raw.canResend),
    resendAvailableAt: nullableText(raw.resendAvailableAt),
  };
}

function schoolAdmin(value: unknown): SchoolAdmin {
  const raw = record(value);
  return {
    id: text(raw.id),
    role: oneOf(raw.role, ['SCHOOL_ADMIN'] as const),
    schoolId: text(raw.schoolId),
    name: nullableText(raw.name),
    email: text(raw.email),
    mobile: text(raw.mobile),
    username: nullableText(raw.username),
    accountStatus: text(raw.accountStatus),
    createdAt: text(raw.createdAt),
    lastLoginAt: nullableText(raw.lastLoginAt),
    invitation: readInvitation(raw.invitation),
  };
}

export function parseSchool(payload: unknown): School {
  return parse(payload, 'school', school);
}

export function parseSchoolPage(payload: unknown): SchoolPage {
  return parse(payload, 'school list', (data) => {
    const raw = record(data);
    const page = record(raw.page);
    return {
      items: list(raw.items).map(school),
      page: {
        page: count(page.page),
        pageSize: count(page.pageSize),
        totalItems: count(page.totalItems),
        totalPages: count(page.totalPages),
      },
    };
  });
}

export function parseSchoolOptions(payload: unknown): SchoolOptions {
  return parse(payload, 'school options', (data) => {
    const raw = record(data);
    const code = record(raw.code);
    const logoPolicy = record(raw.logo);
    const exportPolicy = record(raw.export);
    const types = list(logoPolicy.contentTypes).filter((type): type is LogoContentType =>
      LOGO_TYPES.includes(type as LogoContentType),
    );
    if (types.length === 0) throw new ShapeError();
    return {
      boards: list(raw.boards).map((board) => {
        const item = record(board);
        return { code: text(item.code), name: text(item.name) };
      }),
      states: list(raw.states).map(text),
      grades: list(raw.grades).map(count),
      statuses: list(raw.statuses).map((status) => oneOf(status, STATUSES)),
      code: {
        minLength: count(code.minLength),
        maxLength: count(code.maxLength),
        pattern: text(code.pattern),
      },
      logo: { contentTypes: types, maxBytes: count(logoPolicy.maxBytes) },
      export: { maxRows: count(exportPolicy.maxRows) },
    };
  });
}

export function parseCodeSuggestion(payload: unknown): string {
  return parse(payload, 'school code', (data) => text(record(data).code));
}

export function parseCodeAvailability(payload: unknown): SchoolCodeAvailability {
  return parse(payload, 'school code availability', (data) => {
    const raw = record(data);
    return { code: text(raw.code), available: bool(raw.available) };
  });
}

export function parseUploadedLogo(payload: unknown): UploadedLogo {
  return parse(payload, 'logo upload', (data) => {
    const raw = record(data);
    return {
      id: text(raw.id),
      contentType: oneOf(raw.contentType, LOGO_TYPES),
      sizeBytes: count(raw.sizeBytes),
    };
  });
}

export function parseSchoolAdmins(payload: unknown): SchoolAdmin[] {
  return parse(payload, 'school admins', (data) => list(data).map(schoolAdmin));
}

export function parseSchoolAdmin(payload: unknown): SchoolAdmin {
  return parse(payload, 'school admin', schoolAdmin);
}

export function parseCreateSchoolAdminResult(payload: unknown): CreateSchoolAdminResult {
  return parse(payload, 'school admin', (data) => {
    const raw = record(data);
    return { admin: schoolAdmin(raw.admin), replayed: bool(raw.replayed) };
  });
}

export function parseDeactivateResult(payload: unknown): DeactivateSchoolResult {
  return parse(payload, 'deactivation', (data) => {
    const raw = record(data);
    return {
      school: school(raw.school),
      changed: bool(raw.changed),
      schoolAdminSessionsRevoked: count(raw.schoolAdminSessionsRevoked),
    };
  });
}

export function parseActivateResult(payload: unknown): { school: School; changed: boolean } {
  return parse(payload, 'activation', (data) => {
    const raw = record(data);
    return { school: school(raw.school), changed: bool(raw.changed) };
  });
}
