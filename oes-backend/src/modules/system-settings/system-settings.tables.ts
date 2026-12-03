import type { ColumnType, Generated, Insertable, Selectable, Updateable } from 'kysely';

export const SETTING_SCOPES = ['GLOBAL', 'ORGANIZATION', 'SCHOOL'] as const;
export type SettingScope = (typeof SETTING_SCOPES)[number];

/**
 * `system_settings` table (migration 202612020006). `value` is JSONB: pg returns it parsed,
 * and it is always written as a JSON string (pg would turn a JS array into a Postgres array).
 */
export interface SystemSettingsTable {
  id: Generated<string>;
  scope: SettingScope;
  organization_id: string | null;
  school_id: string | null;
  key: string;
  value: ColumnType<unknown, string, string>;
  description: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export type SystemSettingRow = Selectable<SystemSettingsTable>;
export type NewSystemSettingRow = Insertable<SystemSettingsTable>;
export type SystemSettingUpdate = Updateable<SystemSettingsTable>;

declare module '../../database/schema.js' {
  interface Database {
    system_settings: SystemSettingsTable;
  }
}
