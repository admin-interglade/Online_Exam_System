import { z } from 'zod';

import { paginationQuerySchema } from '../../common/http/pagination.js';
import { idParamsSchema, text } from '../../common/validation/schemas.js';

/** API contract (request/response DTOs). These schemas validate input and generate OpenAPI. */
export const __nameCamel__Schema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    schoolId: z.uuid().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: '__Name__' });

export type __Name__Dto = z.infer<typeof __nameCamel__Schema>;

/** `strictObject` rejects unknown fields, which blocks mass assignment. */
export const create__Name__BodySchema = z.strictObject({ name: text(200) });
export type Create__Name__Body = z.infer<typeof create__Name__BodySchema>;

export const list__Name__QuerySchema = paginationQuerySchema;
export const __nameCamel__ParamsSchema = idParamsSchema;
