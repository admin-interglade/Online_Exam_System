import type { AppModule } from '../module.types.js';

import {
  level3AdminController,
  level3PublicController,
  level3StudentController,
} from './level3.controller.js';

/**
 * Level 3, the in-person exam (docs/level3-api.md): shortlist, venues, slots, allocation,
 * attendance confirmation and admit cards. Three route groups, registered before the generic
 * `/admin/exams` and `/student/exams` routes so the fixed `level-3` segment never reads as an id.
 */
export const level3AdminModule: AppModule = {
  name: 'level3-admin',
  prefix: '/admin/exams/level-3',
  routes: level3AdminController,
};

export const level3StudentModule: AppModule = {
  name: 'level3-student',
  prefix: '/student/exams/level-3',
  routes: level3StudentController,
};

export const level3PublicModule: AppModule = {
  name: 'level3-public',
  prefix: '/exams/level-3',
  routes: level3PublicController,
};

export { reissueAdmitCard } from './level3-admit-card.service.js';

// What the Level 3 results module (docs/level3-results-api.md) builds on.
export { level3Deps } from './level3.controller.js';
export { type CardDocument, Level3Repository } from './level3.repository.js';
export {
  signAdmitCardToken,
  verificationStatus,
  verifyAdmitCardToken,
  zonedInstant,
} from './level3.rules.js';
export {
  type Caller,
  callerOf,
  centralOf,
  clock,
  iso,
  type Level3Deps,
  level3Exam,
  record,
} from './level3.shared.js';
