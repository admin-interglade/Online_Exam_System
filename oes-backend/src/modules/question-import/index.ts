import type { AppModule } from '../module.types.js';

import { questionImportController } from './question-import.controller.js';

/**
 * Bulk question import (epic 55): `/api/v1/admin/question-imports`. Owns `question_imports` and
 * `question_import_rows`; imported questions are saved as PENDING_REVIEW and cannot enter an
 * exam until approved.
 */
export const questionImportModule: AppModule = {
  name: 'question-import',
  prefix: '/admin/question-imports',
  routes: questionImportController,
};
