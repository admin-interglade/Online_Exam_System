/**
 * Competition registration: a signed-in student enrolls in an exam (competition) hosted by the
 * admin, then pays its fee. PROPOSED contract (docs/api-contracts/competition-registration.md),
 * backed by the `exam_registrations` table (PENDING_PAYMENT → CONFIRMED). Pending backend
 * confirmation: README "Pending API contracts" #25.
 */

export interface CompetitionAddress {
  /** Street, house number and area. */
  line: string;
  city: string;
  /** State or region. */
  region: string;
  /** PIN or postal code. */
  postalCode: string;
}

/** `POST /student/exams/:examId/registrations`. The student comes from the session cookie. */
export interface CompetitionRegistrationRequest {
  parentGuardianName: string;
  email: string;
  /** Separators removed, optional leading "+". */
  mobile: string;
  address: CompetitionAddress;
}

/** `exam_registrations.status`. */
export type CompetitionRegistrationStatus = 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED';

export interface CompetitionRegistration {
  registrationId: string;
  examId: string;
  status: CompetitionRegistrationStatus;
}
