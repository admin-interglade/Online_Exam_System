import type { AppModule } from '../module.types.js';

import { examTemplatesController } from './exam-templates.controller.js';

/**
 * Exam templates for Portal Admins (ADR 0020): `/api/v1/admin/exam-templates`. Owns
 * `exam_templates`, `exam_template_versions` and `exam_template_sections`. A published version
 * is locked; changes go into a new version.
 */
export const examTemplatesModule: AppModule = {
  name: 'exam-templates',
  prefix: '/admin/exam-templates',
  routes: examTemplatesController,
};
