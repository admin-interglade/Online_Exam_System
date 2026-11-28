import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

import type { FastifyInstance } from 'fastify';

import { HEADERS } from '../common/constants/headers.js';
import { runWithRequestContext } from '../observability/request-context.js';

/** Accept a caller-supplied ID only if it is short and log-safe; otherwise mint a UUID. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;

export function generateRequestId(req: IncomingMessage): string {
  const incoming = req.headers[HEADERS.REQUEST_ID];
  return typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
}

/**
 * Echoes the correlation ID on every response and opens the async context for the request.
 * It is the first hook to run, so every later hook, handler and log line sees the context.
 */
export function registerRequestContext(app: FastifyInstance): void {
  app.addHook('onRequest', (request, reply, done) => {
    void reply.header(HEADERS.REQUEST_ID, request.id);
    runWithRequestContext(
      {
        correlationId: request.id,
        ip: request.ip,
        userAgent: request.headers['user-agent'],
        principal: null,
      },
      done,
    );
  });
}
