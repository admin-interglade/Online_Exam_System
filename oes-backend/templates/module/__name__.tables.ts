import type { Generated, Insertable, Selectable } from 'kysely';

/**
 * Table types owned by this module. Columns are snake_case; the API uses camelCase DTOs
 * (see __name__.schemas.ts). Keep this in sync with the module's migrations.
 */
export interface __Name__Table {
  id: Generated<string>;
  organization_id: string;
  school_id: string | null;
  name: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type __Name__Row = Selectable<__Name__Table>;
export type New__Name__Row = Insertable<__Name__Table>;

declare module '../../database/schema.js' {
  interface Database {
    __table__: __Name__Table;
  }
}
