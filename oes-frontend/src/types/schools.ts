/**
 * School management and School Admin onboarding (oes-backend ADR 0008, `/api/v1/schools`).
 * Field names match the backend DTOs.
 */

export type SchoolStatus = 'ACTIVE' | 'DEACTIVATED';
export type SchoolCodeSource = 'GENERATED' | 'MANUAL';
export type LogoContentType = 'image/png' | 'image/jpeg' | 'image/webp';

export interface SchoolLogo {
  id: string;
  contentType: LogoContentType;
  sizeBytes: number;
}

export interface School {
  id: string;
  code: string;
  name: string;
  /** Null only for schools created before onboarding existed. */
  board: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  contactPerson: string | null;
  email: string | null;
  phone: string | null;
  logo: SchoolLogo | null;
  grades: number[];
  status: SchoolStatus;
  createdAt: string;
  updatedAt: string;
}

export interface SchoolOptions {
  boards: { code: string; name: string }[];
  states: string[];
  grades: number[];
  statuses: SchoolStatus[];
  code: { minLength: number; maxLength: number; pattern: string };
  logo: { contentTypes: LogoContentType[]; maxBytes: number };
  export: { maxRows: number };
}

export type SchoolSortField = 'name' | 'code' | 'city' | 'state' | 'createdAt';

export interface SchoolListFilters {
  q: string;
  status: SchoolStatus | null;
  board: string | null;
  state: string | null;
  city: string;
}

export interface SchoolListQuery extends SchoolListFilters {
  page: number;
  pageSize: number;
  sort: { field: SchoolSortField; direction: 'asc' | 'desc' };
}

export interface SchoolPage {
  items: School[];
  page: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

/** Editable school details (create and update). */
export interface SchoolDetailsInput {
  name: string;
  board: string;
  address: string;
  city: string;
  state: string;
  contactPerson: string;
  email: string;
  phone: string;
  logoId: string | null;
  grades: number[];
}

export interface CreateSchoolRequest extends SchoolDetailsInput {
  /** Generated once per form; a retried submit returns the same school. */
  requestId: string;
  codeSource: SchoolCodeSource;
  code: string;
  status: SchoolStatus;
}

export type UpdateSchoolRequest = Partial<SchoolDetailsInput>;

export interface SchoolCodeAvailability {
  code: string;
  available: boolean;
}

export type InvitationStatus = 'PENDING' | 'SENT' | 'FAILED' | 'EXPIRED' | 'ACCEPTED';

export interface Invitation {
  status: InvitationStatus;
  expiresAt: string;
  sendCount: number;
  lastSentAt: string | null;
  lastFailureAt: string | null;
  acceptedAt: string | null;
  canResend: boolean;
  resendAvailableAt: string | null;
}

export interface SchoolAdmin {
  id: string;
  role: 'SCHOOL_ADMIN';
  schoolId: string;
  name: string | null;
  email: string;
  mobile: string;
  username: string | null;
  accountStatus: string;
  createdAt: string;
  lastLoginAt: string | null;
  invitation: Invitation | null;
}

export interface CreateSchoolAdminRequest {
  name: string;
  email: string;
  mobile: string;
  username: string | null;
}

export interface CreateSchoolAdminResult {
  admin: SchoolAdmin;
  replayed: boolean;
}

export interface DeactivateSchoolResult {
  school: School;
  changed: boolean;
  schoolAdminSessionsRevoked: number;
}

export interface UploadedLogo {
  id: string;
  contentType: LogoContentType;
  sizeBytes: number;
}

export interface AcceptInvitationRequest {
  token: string;
  newPassword: string;
  confirmPassword: string;
}
