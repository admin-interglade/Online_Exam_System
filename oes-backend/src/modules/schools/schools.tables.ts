import type { Generated, Insertable, Selectable, Updateable } from 'kysely';

import type { LogoContentType, SchoolBoard } from './school-rules.js';

/** `schools` table (migrations 202612020001, 202612030001). Columns are snake_case. */
export interface SchoolsTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  /** Upper case, unique per organization. The database generates one when none is given. */
  code: Generated<string>;
  /** The columns below are null only on schools created before onboarding existed. */
  board: SchoolBoard | null;
  address: string | null;
  city: string | null;
  state: string | null;
  contact_person: string | null;
  email: string | null;
  phone: string | null;
  logo_id: string | null;
  grades: number[] | null;
  /** Client-generated id of the create request; a retry with it returns the same school. */
  onboarding_request_id: string | null;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  /** Audit fields (migration 202612020006): the admin who created / last changed the row. */
  created_by: Generated<string | null>;
  updated_by: Generated<string | null>;
}

/** `school_logos` (migration 202612030001): an uploaded logo in object storage. */
export interface SchoolLogosTable {
  id: Generated<string>;
  organization_id: string;
  storage_key: string;
  content_type: LogoContentType;
  size_bytes: number;
  sha256: string;
  uploaded_by: string | null;
  created_at: Generated<Date>;
}

export type SchoolRow = Selectable<SchoolsTable>;
export type NewSchoolRow = Insertable<SchoolsTable>;
export type SchoolUpdate = Updateable<SchoolsTable>;
export type SchoolLogoRow = Selectable<SchoolLogosTable>;

declare module '../../database/schema.js' {
  interface Database {
    schools: SchoolsTable;
    school_logos: SchoolLogosTable;
  }
}
