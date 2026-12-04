/**
 * Where dashboard actions lead. The payment, exam, result and notification screens are built
 * by their own tickets; until a screen exists its destination stays `null` and the dashboard
 * shows the action disabled with a short note, never a link to a missing page. Fill these in
 * as those features are registered.
 */
export interface StudentDestinations {
  /** Registration-fee payment workflow. */
  readonly payment: string | null;
  /** Payment history and receipts. */
  readonly paymentHistory: string | null;
  /** Exam start for an exam id (the start endpoint revalidates eligibility). */
  readonly examStart: ((examId: string) => string) | null;
  /** Full result for a result id. */
  readonly result: ((resultId: string) => string) | null;
  /** All notifications and announcements. */
  readonly notifications: string | null;
}

export const STUDENT_DESTINATIONS: StudentDestinations = {
  payment: '/app/student/payment',
  paymentHistory: '/app/student/payments',
  examStart: null,
  result: null,
  notifications: null,
};
