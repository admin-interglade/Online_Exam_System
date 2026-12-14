import type { ColumnType, Generated } from 'kysely';

/**
 * Tables of Level 3, the in-person exam (migration 202612170001, docs/level3-api.md). `date` and
 * `time` columns are read through `to_char` in the repository, so the driver never builds a Date.
 */
type NullableNumeric = ColumnType<string | null, string | number | null, string | number | null>;

export const SHORTLIST_STATUSES = ['SHORTLISTED', 'NOT_SHORTLISTED'] as const;
export type ShortlistStatus = (typeof SHORTLIST_STATUSES)[number];
export type QualificationLabel = 'QUALIFIED' | 'NOT_QUALIFIED';
export type ActiveStatus = 'ACTIVE' | 'INACTIVE';
export type AllocationStatus = 'ACTIVE' | 'CANCELLED';
export type AttendanceStatus = 'PENDING' | 'CONFIRMED';
export type AdmitCardStatus = 'GENERATED' | 'PUBLISHED' | 'SUPERSEDED' | 'CANCELLED';

export interface Level3ExamConfigTable {
  exam_id: string;
  organization_id: string;
  level2_exam_id: string | null;
  criteria: ColumnType<Record<string, unknown>, string, string>;
  criteria_version: Generated<number>;
  confirmation_opens_at: Date | null;
  confirmation_closes_at: Date | null;
  shortlist_published_at: Date | null;
  admit_cards_published_at: Date | null;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface Level3ShortlistsTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  student_id: string;
  school_id: string | null;
  source_level2_attempt_id: string | null;
  level2_score: NullableNumeric;
  level2_rank: number | null;
  level2_percentile: NullableNumeric;
  qualification_status: QualificationLabel;
  shortlist_status: ShortlistStatus;
  criteria_version: number;
  notified_version: number | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface Level3VenuesTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  latitude: NullableNumeric;
  longitude: NullableNumeric;
  capacity: number;
  contact_person: string | null;
  contact_number: string | null;
  contact_email: string | null;
  status: Generated<ActiveStatus>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface Level3SlotsTable {
  id: Generated<string>;
  venue_id: string;
  exam_date: ColumnType<Date, string, string>;
  reporting_time: string;
  start_time: string;
  end_time: string;
  capacity: number;
  status: Generated<ActiveStatus>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface Level3RollSequencesTable {
  exam_id: string;
  last_value: Generated<number>;
}

export interface Level3AllocationsTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  student_id: string;
  shortlist_id: string | null;
  school_id: string | null;
  venue_id: string;
  slot_id: string;
  roll_number: string;
  allocation_status: Generated<AllocationStatus>;
  attendance_status: Generated<AttendanceStatus>;
  confirmed_at: Date | null;
  allocated_by: string | null;
  allocated_via: Generated<'ADMIN' | 'AUTO'>;
  allocated_at: Generated<Date>;
  cancelled_at: Date | null;
  cancel_reason: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface Level3AllocationHistoryTable {
  id: Generated<string>;
  allocation_id: string;
  action: 'ALLOCATED' | 'REALLOCATED' | 'CANCELLED';
  previous_venue_id: string | null;
  previous_slot_id: string | null;
  new_venue_id: string | null;
  new_slot_id: string | null;
  reason: string | null;
  changed_by: string | null;
  changed_at: Generated<Date>;
}

export interface Level3AdmitCardsTable {
  id: Generated<string>;
  organization_id: string;
  exam_id: string;
  allocation_id: string;
  admit_card_number: string;
  document_version: Generated<number>;
  pdf_storage_key: string | null;
  status: Generated<AdmitCardStatus>;
  generated_at: Generated<Date>;
  published_at: Date | null;
  reissued_at: Date | null;
  superseded_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface Level3AdmitCardVerificationsTable {
  id: Generated<string>;
  admit_card_id: string | null;
  result: string;
  ip: string | null;
  verified_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    level3_exam_config: Level3ExamConfigTable;
    level3_shortlists: Level3ShortlistsTable;
    level3_venues: Level3VenuesTable;
    level3_slots: Level3SlotsTable;
    level3_roll_sequences: Level3RollSequencesTable;
    level3_allocations: Level3AllocationsTable;
    level3_allocation_history: Level3AllocationHistoryTable;
    level3_admit_cards: Level3AdmitCardsTable;
    level3_admit_card_verifications: Level3AdmitCardVerificationsTable;
  }
}
