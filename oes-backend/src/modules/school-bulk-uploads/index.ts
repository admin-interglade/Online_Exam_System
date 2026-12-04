import type { AppModule } from '../module.types.js';

import { BulkUploadProcessor } from './bulk-upload.processor.js';
import { bulkUploadsController } from './bulk-uploads.controller.js';

/**
 * Bulk student registration for School Admins (ADR 0013): `/api/v1/school-admin/bulk-uploads/*`.
 * Owns `bulk_student_uploads` and `bulk_student_upload_rows`; registers students through the
 * school-students module and processes confirmed uploads as a background job.
 */
export const bulkUploadsModule: AppModule = {
  name: 'school-bulk-uploads',
  prefix: '/school-admin/bulk-uploads',
  routes: bulkUploadsController,
  jobs: (deps) => [new BulkUploadProcessor(deps)],
};

export { BulkUploadProcessor } from './bulk-upload.processor.js';
export { BulkUploadsService } from './bulk-uploads.service.js';
