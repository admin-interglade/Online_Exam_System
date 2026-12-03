import type { Generated, Insertable, Selectable } from 'kysely';

export const CONTACT_TOPICS = ['STUDENT', 'SCHOOL'] as const;
export const CONTACT_CHANNELS = ['WEB_FORM', 'EMAIL', 'PHONE', 'WALK_IN'] as const;
export const CONTACT_STATUSES = ['NEW', 'IN_PROGRESS', 'CLOSED'] as const;
export type ContactTopic = (typeof CONTACT_TOPICS)[number];
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];
export type ContactStatus = (typeof CONTACT_STATUSES)[number];

/** `contact_requests` (migration 202612020012). */
export interface ContactRequestsTable {
  id: Generated<string>;
  organization_id: string;
  reference_no: string;
  user_id: string | null;
  channel: Generated<ContactChannel>;
  topic: ContactTopic;
  name: string;
  email: string;
  phone: string;
  school_name: string | null;
  message: string;
  preferred_time: string | null;
  status: Generated<ContactStatus>;
  handled_by: string | null;
  handled_at: Date | null;
  submitter_ip: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** `reference_counters` (migration 202612020012). */
export interface ReferenceCountersTable {
  name: string;
  period: string;
  last_value: number;
}

export type ContactRequestRow = Selectable<ContactRequestsTable>;
export type NewContactRequestRow = Insertable<ContactRequestsTable>;

declare module '../../database/schema.js' {
  interface Database {
    contact_requests: ContactRequestsTable;
    reference_counters: ReferenceCountersTable;
  }
}
