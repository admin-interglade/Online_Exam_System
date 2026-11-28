import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { AppError } from '../../src/common/errors/app-error.js';
import {
  buildPageMeta,
  paginationQuerySchema,
  sortQuerySchema,
  toLimitOffset,
} from '../../src/common/http/pagination.js';
import { parseOrThrow } from '../../src/common/validation/schemas.js';
import { ProviderError } from '../../src/integrations/errors.js';
import { toErrorResponse } from '../../src/middleware/error-handler.js';

describe('pagination', () => {
  it('defaults and caps page size', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(paginationQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(paginationQuerySchema.parse({ page: '3', pageSize: '50' })).toEqual({
      page: 3,
      pageSize: 50,
    });
  });

  it('computes limit/offset and page metadata', () => {
    expect(toLimitOffset({ page: 3, pageSize: 20 })).toEqual({ limit: 20, offset: 40 });
    expect(buildPageMeta({ page: 1, pageSize: 20 }, 41)).toEqual({
      page: 1,
      pageSize: 20,
      totalItems: 41,
      totalPages: 3,
    });
    expect(buildPageMeta({ page: 1, pageSize: 20 }, 0).totalPages).toBe(0);
  });

  it('parses sort expressions and rejects non-allowlisted fields', () => {
    const schema = sortQuerySchema(['createdAt', 'name'], '-createdAt');
    expect(schema.parse(undefined)).toEqual([{ field: 'createdAt', direction: 'desc' }]);
    expect(schema.parse('name,-createdAt')).toEqual([
      { field: 'name', direction: 'asc' },
      { field: 'createdAt', direction: 'desc' },
    ]);
    expect(schema.safeParse('password').success).toBe(false);
    expect(schema.safeParse('name;drop table x').success).toBe(false);
  });
});

describe('parseOrThrow', () => {
  it('throws VALIDATION_FAILED with field paths', () => {
    const schema = z.object({ email: z.email() });
    try {
      parseOrThrow(schema, { email: 'nope' }, 'body');
      expect.fail('should throw');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('VALIDATION_FAILED');
      expect((error as AppError).details?.[0]?.field).toBe('body.email');
    }
  });
});

describe('toErrorResponse', () => {
  it('passes AppError code, message and details through', () => {
    const response = toErrorResponse(AppError.conflict('Already published.'), 'cid-1');
    expect(response.statusCode).toBe(409);
    expect(response.body).toEqual({
      error: { code: 'CONFLICT', message: 'Already published.', correlationId: 'cid-1' },
    });
  });

  it('hides internal messages of unexpected errors', () => {
    const response = toErrorResponse(new Error('connect ECONNREFUSED 10.0.0.5:5432'), 'cid-2');
    expect(response.statusCode).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(response.body)).not.toContain('10.0.0.5');
  });

  it('maps provider failures to 502 without vendor detail', () => {
    const response = toErrorResponse(
      new ProviderError('sms', 'upstream', { message: 'vendor said X' }),
      'cid-3',
    );
    expect(response.statusCode).toBe(502);
    expect(response.body.error.code).toBe('UPSTREAM_ERROR');
    expect(JSON.stringify(response.body)).not.toContain('vendor said X');
  });
});
