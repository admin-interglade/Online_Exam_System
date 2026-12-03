import type { AppModule } from '../module.types.js';

import { studentProfileController } from './student-profile.controller.js';

/** Public surface of the student-profile module: `/api/v1/student/profile`. */
export const studentProfileModule: AppModule = {
  name: 'student-profile',
  prefix: '/student/profile',
  routes: studentProfileController,
};
