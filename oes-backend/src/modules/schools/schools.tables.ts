import type { Generated, Insertable, Selectable } from 'kysely';

/** `schools` table (migration 202612020001). Columns are snake_case; DTOs are camelCase. */
export interface SchoolsTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  city: string | null;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  /** Audit fields (migration 202612020006): the admin who created / last changed the row. */
  created_by: Generated<string | null>;
  updated_by: Generated<string | null>;
}

export type SchoolRow = Selectable<SchoolsTable>;
export type NewSchoolRow = Insertable<SchoolsTable>;

declare module '../../database/schema.js' {
  interface Database {
    schools: SchoolsTable;
  }
}
