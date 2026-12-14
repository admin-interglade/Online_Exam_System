import type { AppModule } from '../module.types.js';

import { studentProfileController } from './student-profile.controller.js';

/** Public surface of the student-profile module: `/api/v1/student/profile`. */
export const studentProfileModule: AppModule = {
  name: 'student-profile',
  prefix: '/student/profile',
  routes: studentProfileController,
};

/** Image checks shared with pre-exam identity verification (selfie and ID card evidence). */
export {
  inspectPhoto,
  PHOTO_MIME,
  PHOTO_PROBLEM_MESSAGES,
  type PhotoInspection,
} from './student-profile.rules.js';
