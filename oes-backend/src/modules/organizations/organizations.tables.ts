import type { Generated, Insertable, Selectable } from 'kysely';

/**
 * `organizations` table (migration 202612020006): the top of the hierarchy
 * (1 organization → many schools → users). `created_by` / `updated_by` are audit fields.
 */
export interface OrganizationsTable {
  id: Generated<string>;
  code: string;
  name: string;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export type OrganizationRow = Selectable<OrganizationsTable>;
export type NewOrganizationRow = Insertable<OrganizationsTable>;

declare module '../../database/schema.js' {
  interface Database {
    organizations: OrganizationsTable;
  }
}
