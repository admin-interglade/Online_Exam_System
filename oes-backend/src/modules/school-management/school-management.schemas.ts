import { z } from 'zod';

import { schoolSchema } from '../schools/index.js';

/** Result of deactivating a school: the school and how many School Admin sessions ended. */
export const deactivateSchoolResultSchema = z
  .object({
    school: schoolSchema,
    /** False when the school was already deactivated (nothing changed). */
    changed: z.boolean(),
    /** Sessions of the school's School Admins that were ended now. */
    schoolAdminSessionsRevoked: z.int(),
  })
  .meta({ id: 'DeactivateSchoolResult' });

export const activateSchoolResultSchema = z
  .object({ school: schoolSchema, changed: z.boolean() })
  .meta({ id: 'ActivateSchoolResult' });

export const uploadedLogoSchema = z
  .object({
    id: z.uuid(),
    contentType: z.string(),
    sizeBytes: z.int(),
  })
  .meta({ id: 'UploadedSchoolLogo' });
