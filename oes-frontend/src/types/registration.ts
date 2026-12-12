/**
 * Student self-registration (OES-33). Contract: oes-backend `GET /auth/registration-options`
 * and `POST /auth/register` (OpenAPI: StudentRegistrationOptions, RegisterStudentRequest,
 * StudentRegistrationResult).
 */

export type Gender = 'MALE' | 'FEMALE' | 'OTHER' | 'PREFER_NOT_TO_SAY';

export interface RegistrationSchool {
  id: string;
  name: string;
  city: string | null;
}

/** Everything the form offers, published by the backend so the two never drift apart. */
export interface RegistrationOptions {
  /** Active schools configured by Portal Admins, sorted by name. */
  schools: RegistrationSchool[];
  grades: Array<{ value: number; label: string }>;
  genders: Array<{ value: Gender; label: string }>;
  /** Inclusive age bounds the backend checks against the date of birth. */
  ageRange: { min: number; max: number };
  /** ISO date ages are counted on: the organization's age cut-off date, or today when unset. */
  ageAsOf: string;
  passwordPolicy: { minLength: number; maxLength: number };
}

/** A validated, trimmed registration request. Exactly one of the two school fields is set. */
export interface RegisterStudentRequest {
  name: string;
  /** ISO "YYYY-MM-DD". */
  dateOfBirth: string;
  /** What the form displayed. Informational only: the backend computes the real age. */
  age: number;
  grade: number;
  gender: Gender;
  schoolId: string | null;
  schoolNameOther: string | null;
  parentGuardianName: string;
  email: string;
  /** Separators removed, optional leading "+". */
  mobile: string;
  address: string;
  password: string;
}

export type AccountStatus = 'PENDING_PAYMENT' | 'ACTIVE' | 'SUSPENDED';

/** The backend's registration outcome. Contains no personal data. */
export interface RegistrationResult {
  accountId: string;
  status: AccountStatus;
  category:
    | { status: 'ASSIGNED'; id: string; name: string }
    | { status: 'PENDING_REVIEW'; id: null; name: null };
}
