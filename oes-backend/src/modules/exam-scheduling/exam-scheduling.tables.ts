import type { Generated } from 'kysely';

export const SLOT_STORED_STATUSES = ['OPEN', 'CANCELLED'] as const;
export type SlotStoredStatus = (typeof SLOT_STORED_STATUSES)[number];

export const SCHEDULE_CHANGE_KINDS = [
  'SCHEDULED',
  'RESCHEDULED',
  'CANCELLED',
  'SLOT_CHANGED',
] as const;
export type ScheduleChangeKind = (typeof SCHEDULE_CHANGE_KINDS)[number];

/** `exam_slots` (migration 202612090002). The registered count is counted, never stored. */
export interface ExamSlotsTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  label: string | null;
  starts_at: Date;
  ends_at: Date;
  capacity: number;
  status: Generated<SlotStoredStatus>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

/** `exam_schedule_changes` (migration 202612090002): append-only audit of schedule changes. */
export interface ExamScheduleChangesTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  kind: ScheduleChangeKind;
  before: Generated<unknown>;
  after: Generated<unknown>;
  reason: string | null;
  affected_students: Generated<number>;
  changed_by: string | null;
  changed_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    exam_slots: ExamSlotsTable;
    exam_schedule_changes: ExamScheduleChangesTable;
  }
}
