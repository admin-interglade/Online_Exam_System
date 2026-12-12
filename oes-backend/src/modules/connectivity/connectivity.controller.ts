import { randomBytes } from 'node:crypto';

import type { Response } from 'express';
import { z } from 'zod';

import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import { dataResponseSchema, ok, standardErrorResponses } from '../../common/http/response.js';
import { createRateLimiter } from '../../middleware/security.js';
import {
  CONNECTIVITY_DEFAULT_BYTES,
  MAX_SPEED_TEST_BYTES,
} from '../exam-attempts/exam-attempts.rules.js';

const payloadQuerySchema = z.object({
  size: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_SPEED_TEST_BYTES)
    .default(CONNECTIVITY_DEFAULT_BYTES),
});

const connectivitySchema = z.object({ ok: z.literal(true), serverTime: z.string() });

/**
 * The two public endpoints the browser's pre-exam system check times: a tiny response for the
 * round trip and a controlled random payload for the speed test. They return nothing about the
 * infrastructure, are never cached or compressed, and share one rate limit per address.
 */
export function connectivityController(api: ApiRouter, _deps: AppDependencies): void {
  const tags = ['system'];
  // One limiter instance for both routes: they share a single allowance per address.
  const limit = createRateLimiter({ windowMs: 60_000, max: 60 });

  api.get(
    '/',
    {
      preHandler: limit,
      schema: {
        tags,
        summary: 'A tiny response to measure the round trip (public)',
        response: { 200: dataResponseSchema(connectivitySchema), ...standardErrorResponses },
      },
    },
    (_request, response) => {
      response.setHeader('Cache-Control', 'no-store');
      return ok({ ok: true as const, serverTime: new Date().toISOString() });
    },
  );

  api.get(
    '/payload',
    {
      preHandler: limit,
      schema: {
        tags,
        summary: 'A controlled amount of random, incompressible data for the speed test (public)',
        description: `\`size\` bytes (default ${String(CONNECTIVITY_DEFAULT_BYTES)}, 1 to ${String(MAX_SPEED_TEST_BYTES)}); larger is 400.`,
        query: payloadQuerySchema,
        response: standardErrorResponses,
      },
    },
    (request, response: Response) => {
      response
        .status(200)
        .type('application/octet-stream')
        // No transform and an explicit identity encoding: the browser times exactly these bytes.
        .set('Cache-Control', 'no-store, no-transform')
        .set('Content-Encoding', 'identity')
        .set('X-Content-Type-Options', 'nosniff')
        .send(randomBytes(request.query.size));
      return undefined;
    },
  );
}
