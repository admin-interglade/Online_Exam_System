/**
 * School student registration and management. CONFIRMED: implemented by the oes-backend
 * `school-students` module (ADR 0013), School Admins with `students:read` / `students:manage`
 * and a school-scoped session. Paths are relative to VITE_API_BASE_URL (`…/api/v1`).
 *
 * The school is taken from the session. NEVER send a school id: the backend rejects it (400).
 */
const enc = encodeURIComponent;

export const SCHOOL_STUDENT_ENDPOINTS = {
  /** GET: the school, grades, genders, age range, categories, consent and activation rules. */
  options: '/school-admin/students/options',
  /** GET ?dateOfBirth&grade: the category and consent the details would get. */
  categoryPreview: '/school-admin/students/category-preview',
  /** GET ?q&grade&category&status&activation&consent&page&pageSize&sort; POST: register. */
  students: '/school-admin/students',
  /** GET: one student; PATCH { …fields, reason }: correct the profile. */
  student: (id: string) => `/school-admin/students/${enc(id)}`,
  /** POST { reason } */
  deactivate: (id: string) => `/school-admin/students/${enc(id)}/deactivate`,
  /** POST { reason } */
  reactivate: (id: string) => `/school-admin/students/${enc(id)}/reactivate`,
  /** POST: a new activation link by email and SMS (429 + Retry-After during the cooldown). */
  resendActivation: (id: string) => `/school-admin/students/${enc(id)}/activation/resend`,
} as const;

/** The signed-in student's guardian consent (students registered by their school). */
export const GUARDIAN_CONSENT_ENDPOINTS = {
  /** GET: status and statement; POST { guardianName, guardianRelationship, accepted, version }. */
  consent: '/student/guardian-consent',
} as const;
