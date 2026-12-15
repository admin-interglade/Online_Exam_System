/** Configuration service (oes-backend ADR 0011, `/api/v1/admin/settings`). */

export type SettingCategory =
  | 'REGISTRATION'
  | 'PRACTICE'
  | 'QUESTIONS'
  | 'AUTHENTICATION'
  | 'REATTEMPT'
  | 'PROCTORING'
  | 'NOTIFICATIONS'
  | 'MAINTENANCE';

/** DATE values are ISO "YYYY-MM-DD" strings; an empty string means "not set". */
export type SettingDataType = 'NUMBER' | 'BOOLEAN' | 'ENUM' | 'TEXT' | 'DATE';
export type SettingValue = number | boolean | string;

export interface ConfigurationSetting {
  key: string;
  category: SettingCategory;
  label: string;
  description: string;
  dataType: SettingDataType;
  value: SettingValue;
  isDefault: boolean;
  defaultValue: SettingValue;
  min: number | null;
  max: number | null;
  unit: string | null;
  options: { value: string; label: string }[] | null;
  maxLength: number | null;
  sensitive: boolean;
  restricted: boolean;
  editable: boolean;
  lockedReason: string | null;
  inEffect: boolean;
  effectNote: string | null;
  updatedAt: string | null;
  updatedBy: { id: string | null; name: string | null } | null;
}

export interface Configuration {
  categories: { category: SettingCategory; label: string }[];
  settings: ConfigurationSetting[];
}

export interface SettingChange {
  key: string;
  /** `null` = back to the default. */
  value: SettingValue | null;
}

export interface UpdateConfigurationResult {
  changeSetId: string | null;
  updatedCount: number;
  updatedAt: string | null;
  configuration: Configuration;
}

export interface HistoryQuery {
  key: string | null;
  administratorId: string | null;
  from: string | null;
  to: string | null;
  outcome: 'SUCCESS' | 'FAILURE' | null;
  page: number;
  pageSize: number;
}

export interface HistoryEntry {
  id: string;
  changeSetId: string;
  key: string;
  label: string;
  previousValue: SettingValue | null;
  newValue: SettingValue | null;
  restricted: boolean;
  outcome: 'SUCCESS' | 'FAILURE';
  failureReason: string | null;
  administrator: { id: string | null; name: string | null };
  changedAt: string;
}

export interface HistoryPage {
  items: HistoryEntry[];
  page: { page: number; pageSize: number; totalItems: number; totalPages: number };
  administrators: { id: string; name: string | null }[];
}

export interface MaintenanceBanner {
  enabled: boolean;
  message: string | null;
}
