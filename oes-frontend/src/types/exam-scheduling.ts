/**
 * Exam scheduling models (oes-backend docs/exam-scheduling-api.md). An "exam event" is an exam
 * with a window, a registration deadline and optional slots. The server derives `phase`,
 * `registrationState`, every count and every `allowedActions`; screens only read them.
 */

export type AllocationMode = 'ADMIN_ASSIGNED' | 'SELF_SELECT';

/** Derived by the server; the headline label (Draft, Scheduled …) is chosen from it. */
export type EventPhase =
  | 'DRAFT'
  | 'SCHEDULED'
  | 'REGISTRATION_OPEN'
  | 'REGISTRATION_CLOSED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED';

export type RegistrationState = 'NOT_YET_OPEN' | 'OPEN' | 'CLOSED' | 'CANCELLED' | 'UNAVAILABLE';

export type SlotStatus = 'OPEN' | 'FULL' | 'CANCELLED';

/** The stored status of the event row. Kept open: shown as the backend named it. */
export type EventStatus = string;

export type RegistrationStatus = 'CONFIRMED' | 'PENDING_PAYMENT' | 'CANCELLED';

export type AssignedVia = 'ADMIN' | 'SCHOOL' | 'STUDENT';

export interface EventTemplateLink {
  readonly versionId: string;
  readonly templateId: string;
  readonly version: number;
  readonly name: string;
  readonly templateType: 'PRACTICE' | 'ACTUAL';
  /** The template version's own lifecycle status, never the event's. */
  readonly status: string;
}

export interface EventAllowedActions {
  readonly edit: boolean;
  readonly schedule: boolean;
  readonly reschedule: boolean;
  readonly cancel: boolean;
  readonly manageSlots: boolean;
  readonly assign: boolean;
}

export interface EventSlot {
  readonly id: string;
  readonly eventId: string;
  readonly label: string | null;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly capacity: number;
  /** Null in the student view, which does not expose it. */
  readonly registeredCount: number | null;
  readonly remainingCapacity: number;
  readonly status: SlotStatus;
  readonly updatedAt: string | null;
}

/** The event as list rows and the details head show it. Student views leave the counts null. */
export interface ExamEvent {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly status: EventStatus;
  readonly phase: EventPhase;
  readonly registrationState: RegistrationState;
  readonly templateVersion: EventTemplateLink | null;
  readonly category: { readonly id: string; readonly name: string };
  readonly level: { readonly id: string; readonly name: string; readonly sequence: number };
  readonly startsAt: string;
  readonly endsAt: string;
  readonly registrationOpensAt: string | null;
  readonly registrationClosesAt: string | null;
  readonly allocationMode: AllocationMode;
  readonly durationMinutes: number | null;
  readonly totalMarks: number | null;
  readonly passMarks: number | null;
  readonly cancelledAt: string | null;
  readonly cancelReason: string | null;
  readonly slotCount: number;
  readonly availableSlotCount: number;
  readonly capacity: number | null;
  readonly registeredCount: number | null;
  readonly assignedCount: number | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Null when the server sent none (student views). */
  readonly allowedActions: EventAllowedActions | null;
}

export interface ExamEventDetail extends ExamEvent {
  readonly slots: readonly EventSlot[];
}

export interface PageMeta {
  readonly page: number;
  readonly pageSize: number;
  readonly totalItems: number;
  readonly totalPages: number;
}

export interface ExamEventPage {
  readonly items: readonly ExamEvent[];
  readonly page: PageMeta;
}

export interface SchedulingOptions {
  readonly categories: readonly { id: string; name: string }[];
  readonly levels: readonly { id: string; name: string; sequence: number }[];
  readonly allocationModes: readonly AllocationMode[];
  readonly phases: readonly EventPhase[];
  readonly timeZone: string;
  readonly limits: {
    readonly maxSlotCapacity: number;
    readonly maxAssignBatch: number;
    readonly maxReasonLength: number;
  };
}

export type EventSortField = 'name' | 'startsAt' | 'registrationClosesAt' | 'createdAt';

export interface ExamEventQuery {
  readonly q: string;
  readonly categoryId: string | null;
  readonly examLevelId: string | null;
  readonly phase: EventPhase | null;
  /** Calendar days (`YYYY-MM-DD`) of the events' start, in the organization's time zone. */
  readonly from: string | null;
  readonly to: string | null;
  readonly page: number;
  readonly pageSize: number;
  readonly sort: { readonly field: EventSortField; readonly direction: 'asc' | 'desc' };
}

/* ---------- Requests ---------- */

export interface EventInput {
  readonly name: string;
  readonly templateVersionId: string;
  readonly categoryId: string;
  readonly examLevelId: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly registrationOpensAt: string | null;
  readonly registrationClosesAt: string;
  readonly allocationMode: AllocationMode;
}

/** A scheduled event may only be renamed; a draft takes every field. */
export type EventUpdateInput = Partial<EventInput>;

export interface SlotInput {
  readonly label: string | null;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly capacity: number;
}

export type SlotHandling = 'KEEP' | 'SHIFT';

export interface RescheduleInput {
  readonly startsAt?: string;
  readonly endsAt?: string;
  readonly registrationClosesAt?: string;
  readonly registrationOpensAt?: string | null;
  readonly slotHandling: SlotHandling;
  readonly reason: string;
  readonly expectedUpdatedAt: string;
}

export interface RescheduleConflict {
  readonly slotId: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly reason: string;
}

export interface RescheduleImpact {
  readonly slotCount: number;
  readonly shiftedSlotCount: number;
  readonly affectedStudents: number;
  readonly affectedSchools: number;
  readonly conflicts: readonly RescheduleConflict[];
}

/** How many notifications the server queued. Never delivery status. */
export interface QueuedNotifications {
  readonly students: number;
  readonly schools: number;
}

export interface RescheduleResult {
  readonly applied: boolean;
  readonly valid: boolean;
  readonly event: ExamEventDetail;
  readonly impact: RescheduleImpact;
  /** Null for a preview. */
  readonly notifications: QueuedNotifications | null;
}

export interface CancelResult {
  readonly event: ExamEventDetail;
  readonly notifications: QueuedNotifications;
}

/* ---------- Assignments ---------- */

export type EligibilityReason =
  | 'ACCOUNT_INACTIVE'
  | 'NOT_ELIGIBLE_CATEGORY'
  | 'CATEGORY_REVIEW_PENDING'
  | 'AGE_OUT_OF_RANGE'
  | 'ALREADY_ASSIGNED';

export interface Eligibility {
  readonly eligible: boolean;
  /** Kept as sent: a reason this screen does not know is still shown. */
  readonly reason: string | null;
}

export interface EligibleStudent {
  readonly studentId: string;
  readonly fullName: string;
  readonly grade: number | null;
  readonly school: { readonly id: string; readonly name: string } | null;
  readonly registration: {
    readonly registrationId: string;
    readonly status: RegistrationStatus;
    readonly slotId: string | null;
  } | null;
  readonly eligibility: Eligibility;
}

export interface EligibleStudentQuery {
  readonly q: string;
  readonly schoolId: string | null;
  readonly page: number;
  readonly pageSize: number;
}

export interface EligibleStudentPage {
  readonly items: readonly EligibleStudent[];
  readonly page: PageMeta;
}

export interface AssignmentSlotRef {
  readonly id: string;
  readonly label: string | null;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly status: SlotStatus;
}

export interface AssignmentItem {
  readonly registrationId: string;
  readonly reference: string;
  readonly student: {
    readonly id: string;
    readonly fullName: string;
    readonly grade: number | null;
  };
  readonly school: { readonly id: string; readonly name: string } | null;
  readonly status: RegistrationStatus;
  readonly slot: AssignmentSlotRef | null;
  readonly assignedAt: string | null;
  readonly assignedVia: AssignedVia | null;
}

export interface AssignmentQuery {
  readonly q: string;
  readonly slotId: string | null;
  readonly status: RegistrationStatus | null;
  readonly schoolId: string | null;
  readonly sort: {
    readonly field: 'studentName' | 'assignedAt';
    readonly direction: 'asc' | 'desc';
  };
  readonly page: number;
  readonly pageSize: number;
}

export interface AssignmentPage {
  readonly items: readonly AssignmentItem[];
  readonly page: PageMeta;
}

export interface AssignResult {
  readonly assigned: readonly {
    readonly registrationId: string;
    readonly studentId: string;
    readonly reference: string;
  }[];
  readonly slot: EventSlot;
  readonly notifications: QueuedNotifications;
}

export interface MoveResult {
  readonly registration: AssignmentItem;
  readonly slot: EventSlot;
  readonly notifications: QueuedNotifications;
}

export interface ScheduleChange {
  readonly id: string;
  readonly kind: string;
  readonly changedAt: string;
  readonly reason: string | null;
  readonly affectedStudents: number;
  readonly before: Readonly<Record<string, string | number | null>>;
  readonly after: Readonly<Record<string, string | number | null>>;
}

/* ---------- Student views ---------- */

export interface MyRegistration {
  readonly registrationId: string;
  readonly reference: string;
  readonly status: RegistrationStatus;
  readonly slot: {
    readonly id: string;
    readonly label: string | null;
    readonly startsAt: string;
    readonly endsAt: string;
    readonly status: SlotStatus;
  } | null;
  readonly assignedAt: string | null;
}

export interface StudentExamEvent extends ExamEvent {
  readonly eligibility: Eligibility;
  readonly myRegistration: MyRegistration | null;
}

export interface StudentExamEventDetail extends StudentExamEvent {
  readonly slots: readonly EventSlot[];
}

export interface StudentExamEventPage {
  readonly items: readonly StudentExamEvent[];
  /** Null when the server sent no page information. */
  readonly page: PageMeta | null;
}

export interface RegistrationConfirmation {
  readonly registrationId: string;
  readonly reference: string;
  readonly status: RegistrationStatus;
  readonly confirmedAt: string | null;
  readonly eventName: string;
  readonly slot: EventSlot;
}
