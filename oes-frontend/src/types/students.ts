import { type AuditEntry } from './school-admins';

/** Central student management (oes-backend ADR 0010, `/api/v1/admin/students`). */

export type StudentStatus = 'ACTIVE' | 'PENDING_PAYMENT' | 'DEACTIVATED' | 'MERGED';
export type StudentAction = 'EDIT' | 'DEACTIVATE' | 'REACTIVATE' | 'MERGE';
export type ProfileField = 'dateOfBirth' | 'grade' | 'schoolId';

export interface Ref {
  id: string;
  name: string;
}

export interface StudentSummary {
  id: string;
  name: string;
  email: string;
  mobile: string;
  school: (Ref & { code: string }) | null;
  schoolNameOther: string | null;
  category: Ref | null;
  categoryStatus: 'ASSIGNED' | 'PENDING_REVIEW';
  grade: number;
  status: StudentStatus;
  registeredAt: string;
}

export interface StudentDetail extends StudentSummary {
  dateOfBirth: string;
  ageAtRegistration: number;
  gender: string;
  parentGuardianName: string;
  address: string;
  emailVerified: boolean;
  mobileVerified: boolean;
  categoryReviewReason: string | null;
  deactivation: { at: string; reason: string | null; by: string | null } | null;
  mergedInto: (Ref & { mergedAt: string }) | null;
  pendingChangeRequestId: string | null;
  updatedAt: string;
  allowedActions: StudentAction[];
}

export type StudentSortField = 'name' | 'email' | 'grade' | 'registeredAt';

export interface StudentFilters {
  name: string;
  email: string;
  mobile: string;
  schoolId: string | null;
  /** A category id or PENDING_REVIEW. */
  category: string | null;
  grade: number | null;
  status: StudentStatus | null;
}

export interface StudentListQuery extends StudentFilters {
  page: number;
  pageSize: number;
  sort: { field: StudentSortField; direction: 'asc' | 'desc' };
}

export interface Page<T> {
  items: T[];
  page: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

export interface StudentOptions {
  categories: (Ref & { isActive: boolean })[];
  grades: number[];
  statuses: StudentStatus[];
}

export interface ExamRef {
  id: string;
  code: string;
  title: string;
}

export interface Section<T> {
  items: T[];
  truncated: boolean;
}

export interface StudentPayment {
  id: string;
  purpose: string;
  exam: ExamRef | null;
  amount: string;
  amountRefunded: string;
  currency: string;
  status: string;
  provider: string;
  paidAt: string | null;
  createdAt: string;
}

export interface StudentAttempt {
  id: string;
  exam: ExamRef;
  attemptNumber: number;
  status: string;
  startedAt: string;
  submittedAt: string | null;
  disqualifiedReason: string | null;
}

export interface StudentResult {
  id: string;
  exam: ExamRef;
  attemptId: string;
  marksObtained: string;
  totalMarks: string;
  percentage: string;
  rank: number | null;
  percentile: string | null;
  grade: string | null;
  outcome: string;
  status: string;
  publishedAt: string | null;
}

export interface StudentProctoring {
  flaggedSnapshots: {
    id: string;
    attemptId: string;
    exam: ExamRef;
    capturedAt: string;
    flags: string[];
    reviewStatus: string;
    reviewNote: string | null;
  }[];
  events: {
    id: string;
    attemptId: string;
    exam: ExamRef;
    eventType: string;
    severity: string;
    occurredAt: string;
  }[];
  truncated: boolean;
}

export interface CategoryView {
  status: 'ASSIGNED' | 'PENDING_REVIEW';
  id: string | null;
  name: string | null;
}

export interface ProfileChangeEntry {
  id: string;
  source: 'ADMIN_EDIT' | 'CHANGE_REQUEST';
  changeRequestId: string | null;
  changes: { field: ProfileField; from: string | number | null; to: string | number | null }[];
  categoryBefore: CategoryView | null;
  categoryAfter: CategoryView | null;
  reason: string;
  changedBy: { id: string | null; name: string | null };
  createdAt: string;
}

export interface StudentHistory {
  profileChanges: ProfileChangeEntry[];
  audit: { available: boolean; entries: AuditEntry[] };
}

export interface UpdateStudentRequest {
  dateOfBirth?: string;
  grade?: number;
  schoolId?: string;
  reason: string;
}

export interface UpdateStudentResult {
  student: StudentDetail;
  updatedFields: ProfileField[];
  categoryRecalculated: boolean;
  categoryBefore: CategoryView;
  categoryAfter: CategoryView;
}

export interface StudentStatusResult {
  student: StudentDetail;
  changed: boolean;
  sessionsRevoked: number;
}

export interface MergeConflict {
  code: string;
  message: string;
}

export interface MergePreview {
  source: StudentSummary;
  target: StudentSummary;
  toMove: Record<string, number>;
  conflicts: MergeConflict[];
  canMerge: boolean;
}

export interface MergeRequest {
  sourceStudentId: string;
  targetStudentId: string;
  reason: string;
  identityVerification: string;
  confirm: true;
}

export interface MergeResult {
  mergeId: string;
  source: StudentDetail;
  target: StudentDetail;
  moved: Record<string, number>;
}

export type ChangeRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface ChangeRequest {
  id: string;
  student: { id: string; name: string; email: string; schoolName: string | null };
  changes: {
    field: ProfileField;
    current: string | number | null;
    requested: string | number;
    currentLabel: string | null;
    requestedLabel: string | null;
  }[];
  studentNote: string | null;
  status: ChangeRequestStatus;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionReason: string | null;
}

export interface DecisionResult {
  request: ChangeRequest;
  update: Omit<UpdateStudentResult, 'student'> | null;
}
