import { z } from 'zod';

/**
 * Pagination, sorting and filtering conventions.
 *
 *   GET /api/v1/things?page=2&pageSize=50&sort=-createdAt,name&status=active
 *
 * - `page` is 1-based; `pageSize` defaults to 20 and is capped at 100.
 * - `sort` is a comma list of allowlisted fields; a leading `-` means descending.
 * - Filters are plain named query parameters declared per endpoint. Never pass raw filter
 *   expressions to the database.
 * - For very large or fast-changing collections, use cursor pagination (`cursor`, `limit`)
 *   instead. Offsets degrade linearly with depth.
 */

export const PAGINATION = { defaultPage: 1, defaultPageSize: 20, maxPageSize: 100 } as const;

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(PAGINATION.defaultPage),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.maxPageSize)
    .default(PAGINATION.defaultPageSize),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const pageMetaSchema = z.object({
  page: z.number().int(),
  pageSize: z.number().int(),
  totalItems: z.number().int(),
  totalPages: z.number().int(),
});

export type PageMeta = z.infer<typeof pageMetaSchema>;

export function toLimitOffset({ page, pageSize }: PaginationQuery): {
  limit: number;
  offset: number;
} {
  return { limit: pageSize, offset: (page - 1) * pageSize };
}

export function buildPageMeta(query: PaginationQuery, totalItems: number): PageMeta {
  return {
    page: query.page,
    pageSize: query.pageSize,
    totalItems,
    totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / query.pageSize),
  };
}

export interface SortField<TField extends string> {
  readonly field: TField;
  readonly direction: 'asc' | 'desc';
}

/**
 * Builds a `sort` query schema restricted to `allowed` fields. Because only allowlisted
 * identifiers survive validation, the result is safe to map to columns. The API field names
 * are camelCase; map them to snake_case columns in the repository.
 */
export function sortQuerySchema<const TField extends string>(
  allowed: readonly [TField, ...TField[]],
  defaultSort?: string,
) {
  const allowedSet: ReadonlySet<string> = new Set(allowed);
  return z
    .string()
    .max(200)
    .optional()
    .default(defaultSort ?? '')
    .transform((value, ctx): SortField<TField>[] => {
      const result: SortField<TField>[] = [];
      for (const raw of value.split(',').map((part) => part.trim())) {
        if (raw === '') continue;
        const direction = raw.startsWith('-') ? 'desc' : 'asc';
        const field = raw.replace(/^[-+]/, '');
        if (!allowedSet.has(field)) {
          ctx.addIssue({
            code: 'custom',
            message: `cannot sort by "${field}"; allowed: ${allowed.join(', ')}`,
          });
          return z.NEVER;
        }
        result.push({ field: field as TField, direction });
      }
      return result;
    });
}
