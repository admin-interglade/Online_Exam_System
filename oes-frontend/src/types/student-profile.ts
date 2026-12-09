/**
 * Student profile: R8 `GET /student/profile` and R9 `PUT /student/profile`. CONFIRMED by the
 * backend (oes-backend docs/student-portal-api.md; contract in docs/api-contracts/student-profile.md).
 * Field names follow registration (OES-33).
 */

/** Image types accepted for the profile photo (same set as proctoring snapshots). */
export type PhotoContentType = 'image/jpeg' | 'image/png' | 'image/webp';

export interface StudentProfile {
  id: string;
  /** The verified photo used for proctoring identity checks; null when none is on file. */
  photo: { url: string; updatedAt: string | null } | null;
  /** Locked after registration: only an administrator can change these. */
  personal: {
    name: string;
    /** ISO "YYYY-MM-DD". */
    dateOfBirth: string | null;
    grade: { value: number; label: string } | null;
    gender: string | null;
    /** A registered school, or the name typed under "not listed". */
    school: { name: string; listed: boolean } | null;
  };
  /** Editable by the student. */
  contact: {
    email: string;
    mobile: string;
    emailVerified: boolean | null;
    mobileVerified: boolean | null;
    parentGuardianName: string | null;
  };
  /** Editable by the student. */
  address: string | null;
  /** Limits the backend enforces; the page checks them first for quick feedback. */
  policy: {
    photo: { maxBytes: number; allowedTypes: PhotoContentType[] };
    password: { minLength: number; maxLength: number };
  };
}

/**
 * R9 body. Only editable fields exist here, and only the ones being changed are sent.
 * The photo travels inside the same JSON request (no separate upload API).
 */
export interface UpdateStudentProfileRequest {
  email?: string;
  mobile?: string;
  parentGuardianName?: string;
  address?: string;
  photo?: { contentType: PhotoContentType; data: string };
}

/** R5 `PUT /auth/change-password` (implemented by the backend, OES-36). */
export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export interface ChangePasswordResult {
  /** Sessions on other devices that were signed out. */
  otherSessionsRevoked: number;
  /** The security policy ended this session too: sign in again with the new password. */
  signInRequired: boolean;
}

/* ---------- Profile change requests (ADR 0010) ---------- */

/** The locked fields a student may ask an administrator to correct. */
export type ChangeableProfileField = 'dateOfBirth' | 'grade' | 'schoolId';

export type ProfileChangeRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface ProfileChange {
  field: ChangeableProfileField;
  /** The value on the profile when the request was made. */
  current: string | number | null;
  requested: string | number;
  /** School names for `schoolId` changes. */
  currentLabel: string | null;
  requestedLabel: string | null;
}

export interface ProfileChangeRequest {
  id: string;
  changes: ProfileChange[];
  /** The student's own note. */
  studentNote: string | null;
  status: ProfileChangeRequestStatus;
  createdAt: string;
  decidedAt: string | null;
  /** The administrator's reason for the decision. */
  decisionReason: string | null;
}

/** At least one of the three fields; only the fields the student filled in are sent. */
export interface SubmitProfileChangeRequest {
  /** "YYYY-MM-DD". */
  dateOfBirth?: string;
  /** 1 to 12. */
  grade?: number;
  schoolId?: string;
  /** Up to 1000 characters. */
  note?: string;
}
