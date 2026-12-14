import type { AppModule } from '../module.types.js';

import { myExamsController } from './my-exams.controller.js';

/**
 * The student's "My Exams" page (docs/my-exams-api.md): `GET /api/v1/student/exams/my-exams`
 * and `GET /api/v1/student/exams/:examId/calendar`. Read-only: it owns no table. Starting and
 * resuming stay with exam-attempts (`POST /:examId/start`); results and scorecards with
 * exam-evaluation and certificates.
 */
export const myExamsModule: AppModule = {
  name: 'my-exams',
  prefix: '/student/exams',
  routes: myExamsController,
};
