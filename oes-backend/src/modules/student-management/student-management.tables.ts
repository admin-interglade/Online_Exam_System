import type { ColumnType, Generated } from 'kysely';

/** Tables owned by the student-management module (migration 202612030002, ADR 0010). */

type Json<T> = ColumnType<T, string, string>;

export interface FieldChange {
  readonly field: 'dateOfBirth' | 'grade' | 'schoolId';
  readonly from: string | number | null;
  readonly to: string | number | null;
}

export interface CategorySnapshot {
  readonly status: 'ASSIGNED' | 'PENDING_REVIEW';
  readonly id: string | null;
  readonly name: string | null;
}

export interface StudentProfileChangesTable {
  id: Generated<string>;
  organization_id: string;
  student_id: string;
  source: 'ADMIN_EDIT' | 'CHANGE_REQUEST';
  change_request_id: string | null;
  changes: Json<FieldChange[]>;
  category_before: Json<CategorySnapshot | null>;
  category_after: Json<CategorySnapshot | null>;
  reason: string;
  changed_by: string | null;
  created_at: Generated<Date>;
}

export interface RequestedChanges {
  readonly dateOfBirth?: string;
  readonly grade?: number;
  readonly schoolId?: string;
}

export type ChangeRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface ProfileChangeRequestsTable {
  id: Generated<string>;
  organization_id: string;
  student_id: string;
  requested_changes: Json<RequestedChanges>;
  student_note: string | null;
  status: Generated<ChangeRequestStatus>;
  decided_by: string | null;
  decided_at: Date | null;
  decision_reason: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface StudentMergesTable {
  id: Generated<string>;
  organization_id: string;
  source_student_id: string;
  target_student_id: string;
  reason: string;
  identity_verification: string;
  moved: Json<Record<string, number>>;
  merged_by: string | null;
  created_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    student_profile_changes: StudentProfileChangesTable;
    profile_change_requests: ProfileChangeRequestsTable;
    student_merges: StudentMergesTable;
  }
}
