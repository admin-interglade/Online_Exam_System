import type { Generated } from 'kysely';

/** Tables owned by the school-students module (migration 202612040001, ADR 0013). */

export type RegistrationSource = 'MANUAL' | 'BULK_UPLOAD';
export type DeliveryStatus = 'PENDING' | 'SENT' | 'FAILED' | 'NOT_SENT';
export type ConsentStatus = 'PENDING' | 'GIVEN' | 'NOT_REQUIRED';

export interface SchoolStudentRegistrationsTable {
  student_id: string;
  organization_id: string;
  school_id: string;
  registered_by: string | null;
  source: RegistrationSource;
  bulk_upload_id: string | null;
  bulk_upload_row: number | null;
  request_id: string | null;
  activation_email_status: Generated<DeliveryStatus>;
  activation_sms_status: Generated<DeliveryStatus>;
  activation_last_sent_at: Date | null;
  activation_send_count: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface GuardianConsentsTable {
  student_id: string;
  organization_id: string;
  status: ConsentStatus;
  guardian_email: string | null;
  guardian_mobile: string | null;
  given_at: Date | null;
  given_by: string | null;
  guardian_name: string | null;
  guardian_relationship: string | null;
  consent_version: string | null;
  given_ip: string | null;
  given_user_agent: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    school_student_registrations: SchoolStudentRegistrationsTable;
    guardian_consents: GuardianConsentsTable;
  }
}
