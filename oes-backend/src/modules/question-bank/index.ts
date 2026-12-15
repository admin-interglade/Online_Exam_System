import type { AppModule } from '../module.types.js';

import { questionBankController } from './question-bank.controller.js';

export { QuestionBankPermissions } from './question-bank.permissions.js';

/**
 * Question bank review (docs/question-bank-api.md): `/api/v1/admin/questions`. Lists questions
 * and moves imported ones from PENDING_REVIEW to APPROVED (or REJECTED), so templates and exams
 * can use them. The `questions` table itself is declared by the question-import module.
 */
export const questionBankModule: AppModule = {
  name: 'question-bank',
  prefix: '/admin/questions',
  routes: questionBankController,
};
