import type { Generated, Insertable, Selectable } from 'kysely';

import type { TemplateStatus } from './email-templates.rules.js';

/** Tables owned by email template management (migration 202612070001). */
export interface EmailTemplatesTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  /** A key of `EMAIL_EVENTS`. Never changes after creation. */
  event_type: string;
  language: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export interface EmailTemplateVersionsTable {
  id: Generated<string>;
  template_id: string;
  /** 1, 2, 3 … within the template. */
  version: number;
  subject: string;
  html_body: string;
  text_body: string;
  /** Only a DRAFT version may be changed. */
  status: Generated<TemplateStatus>;
  activated_at: Date | null;
  deactivated_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export type EmailTemplateRow = Selectable<EmailTemplatesTable>;
export type EmailTemplateVersionRow = Selectable<EmailTemplateVersionsTable>;
export type NewEmailTemplateVersionRow = Insertable<EmailTemplateVersionsTable>;

declare module '../../database/schema.js' {
  interface Database {
    email_templates: EmailTemplatesTable;
    email_template_versions: EmailTemplateVersionsTable;
  }
}
