import type { Generated, Selectable } from 'kysely';

import type { TemplateStatus } from './sms-templates.rules.js';

/** Tables owned by SMS template management (migration 202612070002). */
export interface SmsTemplatesTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  /** A key of `MESSAGE_EVENTS`. Never changes after creation. */
  event_type: string;
  language: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export interface SmsTemplateVersionsTable {
  id: Generated<string>;
  template_id: string;
  version: number;
  body: string;
  dlt_template_id: string | null;
  dlt_approved_text: string | null;
  /** Only a DRAFT version may be changed. */
  status: Generated<TemplateStatus>;
  activated_at: Date | null;
  deactivated_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export type SmsTemplateRow = Selectable<SmsTemplatesTable>;
export type SmsTemplateVersionRow = Selectable<SmsTemplateVersionsTable>;

declare module '../../database/schema.js' {
  interface Database {
    sms_templates: SmsTemplatesTable;
    sms_template_versions: SmsTemplateVersionsTable;
  }
}
